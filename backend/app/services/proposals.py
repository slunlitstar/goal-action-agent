"""草案服务：生成候选、读取、接受（事务落库）与拒绝。

关键约定（见 03 规则与 B后端交接）：
- 生成只保存候选，不写 Task 表，不提升 revision；
- 模型无权决定 can_accept，后端重算容量与冲突；
- 接受时重新核对 revision 与容量，同一事务创建任务、激活目标、写变更；
- 拒绝只改状态，不动计划，不提升 revision。
"""
from __future__ import annotations

import uuid
import re
from collections import defaultdict
from datetime import date

from sqlalchemy import select, update
from sqlalchemy.orm import Session
from pydantic import ValidationError

from app.adapters.base import InternalPlanCandidate, InternalPlannerTask
from app.adapters.factory import get_workspace_planner
from app.core.config import get_settings
from app.core.errors import (
    ConflictError,
    NotFoundError,
    ValidationAppError,
    ExternalFailureError,
)
from app.core.meta import server_now
from app.db.models import (
    AvailabilityDay,
    ChangeRecord,
    Goal,
    PlanProposal,
    Task,
)
from app.schemas.proposal import (
    AcceptInput,
    ProposalGenerate,
    ProposalPatch,
    RejectInput,
    PlanProposal as PublicPlanProposal,
)
from app.services import goals as goals_service, workspace
from app.services.serializers import task_to_dict


# ---------------- 上下文构建 ----------------

def _occupancy_map(
    db: Session, exclude_goal_id: str | None = None
) -> tuple[dict[date, int], dict[date, list[str]]]:
    """未完成任务的每日占用，区分“确定”与“未知”。

    返回 (occupancy, unknown)：
    - occupancy: date -> 确定剩余分钟合计（remaining 非 None）；
    - unknown:   date -> [task_id]，remaining 为 None 的任务，不能当 0，
      否则会高估可用容量；由容量校验加 WORKLOAD_UNKNOWN 冲突并拦截接受。
    exclude_goal_id 用于调整上下文，排除待重排的本目标。
    """
    occupancy: dict[date, int] = defaultdict(int)
    unknown: dict[date, list[str]] = defaultdict(list)
    stmt = select(Task).where(Task.execution_status != "done")
    if exclude_goal_id is not None:
        stmt = stmt.where(Task.goal_id != exclude_goal_id)
    for task in db.scalars(stmt).all():
        if task.scheduled_date is None:
            continue
        if task.remaining_minutes is None:
            unknown[task.scheduled_date].append(task.id)
        else:
            occupancy[task.scheduled_date] += task.remaining_minutes
    return occupancy, unknown


def _build_context(db: Session, goal: Goal, today: date) -> dict:
    """从最新数据库构建平台输入 context。"""
    budget_rows = db.scalars(
        select(AvailabilityDay)
        .where(
            AvailabilityDay.day_date >= today,
            AvailabilityDay.day_date <= goal.deadline,
        )
        .order_by(AvailabilityDay.day_date)
    ).all()
    occupancy, _unknown = _occupancy_map(db)

    return {
        "timezone": "Asia/Shanghai",
        "current_date": str(today),
        "workspace_revision": workspace.get_revision(db),
        "goal": {
            "title": goal.title,
            "description": goal.description,
            "deadline": str(goal.deadline),
        },
        "availability": [
            {
                "date": str(row.day_date),
                "available_minutes": row.available_minutes,
                "existing_occupancy_minutes": occupancy.get(row.day_date, 0),
            }
            for row in budget_rows
        ],
    }


def _build_adjust_context(db: Session, goal: Goal, today: date) -> dict:
    """调整上下文：本目标未完成任务将被整体重排，占用先释放。

    availability 的 existing_occupancy 只统计“其他目标”的未完成任务，
    避免待重排任务把自己当前的日期占死、导致无法互相移动。
    """
    budget_rows = db.scalars(
        select(AvailabilityDay)
        .where(
            AvailabilityDay.day_date >= today,
            AvailabilityDay.day_date <= goal.deadline,
        )
        .order_by(AvailabilityDay.day_date)
    ).all()

    # 复用统一占用：existing_occupancy 只含其他目标；未知剩余量不写为 0
    other_occupancy, _other_unknown = _occupancy_map(
        db, exclude_goal_id=goal.id
    )

    task_rows = db.scalars(
        select(Task)
        .where(Task.goal_id == goal.id)
        .order_by(Task.created_at)
    ).all()
    return {
        "timezone": "Asia/Shanghai",
        "current_date": str(today),
        "workspace_revision": workspace.get_revision(db),
        "tasks_complete": True,
        "occupancy_scope": "other_goals_only",
        "goal": {
            "id": goal.id,
            "title": goal.title,
            "description": goal.description,
            "deadline": str(goal.deadline),
        },
        "availability": [
            {
                "date": str(row.day_date),
                "available_minutes": row.available_minutes,
                "existing_occupancy_minutes": (None if _other_unknown.get(row.day_date)
                    else other_occupancy.get(row.day_date, 0)),
            }
            for row in budget_rows
        ],
        "tasks": [
            {
                "id": task.id,
                "goal_id": task.goal_id,
                "title": task.title,
                "required": task.required,
                "notes": task.notes,
                "estimated_minutes": task.estimated_minutes,
                "remaining_minutes": task.remaining_minutes,
                "execution_status": task.execution_status,
                "scheduled_date": (
                    str(task.scheduled_date) if task.scheduled_date else None
                ),
            }
            for task in task_rows
        ],
    }


# ---------------- 候选组装与确定性校验 ----------------

def _assemble_payload(
    candidate: InternalPlanCandidate,
    goal: Goal,
    base_revision: int,
    provider: str,
    today: date,
    budget_map: dict[date, int],
    occupancy: dict[date, int],
    unknown: dict[date, list[str]],
) -> dict:
    """把内部候选转换为对外 PlanProposal，后端重算容量并生成任务 ID。"""
    assembled: list[tuple[str, object, dict]] = []
    day_load: dict[date, int] = defaultdict(int)

    for internal in candidate.tasks:
        task_id = str(uuid.uuid4())
        after = {
            "id": task_id,
            "goal_id": goal.id,
            "title": internal.title,
            "estimated_minutes": internal.estimated_minutes,
            "remaining_minutes": internal.estimated_minutes,
            "execution_status": "todo",
            "scheduled_date": str(internal.scheduled_date),
            "required": internal.required,
            "notes": internal.notes,
        }
        assembled.append((task_id, internal, after))
        day_load[internal.scheduled_date] += internal.estimated_minutes

    conflicts = []
    for day, load in day_load.items():
        if day < today or day > goal.deadline:
            conflicts.append(
                {
                    "code": "DATE_OUT_OF_RANGE",
                    "message": f"日期 {day} 超出当前日期到截止日的范围。",
                    "task_ids": [
                        tid for tid, internal, _ in assembled if internal.scheduled_date == day
                    ],
                    "date": str(day),
                }
            )
        # 该日存在剩余量未知的占用任务：不能当 0，拦截并要求澄清
        if unknown.get(day):
            conflicts.append(
                {
                    "code": "WORKLOAD_UNKNOWN",
                    "message": (
                        f"日期 {day} 存在剩余量未知的任务，无法核对容量，"
                        "请先澄清剩余分钟。"
                    ),
                    "task_ids": list(unknown[day]),
                    "date": str(day),
                }
            )
        budget = budget_map.get(day, 0)
        used = occupancy.get(day, 0)
        if load + used > budget:
            conflicts.append(
                {
                    "code": "DAILY_CAPACITY_EXCEEDED",
                    "message": (
                        f"日期 {day} 排期 {load + used} 分钟，超过预算 {budget} 分钟。"
                    ),
                    "task_ids": [
                        tid for tid, internal, _ in assembled if internal.scheduled_date == day
                    ],
                    "date": str(day),
                }
            )

    # 本候选未排任务、但其他目标在某日有未知占用，也要拦截，不能漏报
    for day, task_ids in unknown.items():
        if today <= day <= goal.deadline and not any(
            c["code"] == "WORKLOAD_UNKNOWN" and c["date"] == str(day)
            for c in conflicts
        ):
            conflicts.append(
                {
                    "code": "WORKLOAD_UNKNOWN",
                    "message": f"日期 {day} 存在剩余量未知的任务，无法核对容量。",
                    "task_ids": list(task_ids),
                    "date": str(day),
                }
            )

    # Five-field low-code output has no structured total for empty-task branches.
    # Never extract a supposedly authoritative total from natural-language reasons.
    total_required = candidate.total_required_minutes
    if total_required <= 0:
        total_required = sum(
            internal.estimated_minutes for _, internal, _ in assembled
        )
    if total_required == 0 and not assembled:
        conflicts.append({
            "code": "WORKLOAD_UNKNOWN",
            "message": "候选未提供可独立计算的结构化工作量；需求与缺口数字暂不可用，请阅读结论及说明。",
            "task_ids": [],
        })
    total_available = sum(
        max(0, budget_map.get(day, 0) - occupancy.get(day, 0))
        for day in budget_map if today <= day <= goal.deadline
    )
    deficit = max(0, total_required - total_available)
    can_accept = (
        candidate.outcome == "feasible" and not conflicts and len(assembled) > 0
    )

    changes = [
        {
            "operation": "create",
            "task_id": tid,
            "before": None,
            "after": after,
            "reason": "初始排期",
        }
        for tid, _, after in assembled
    ]
    return {
        "summary": candidate.summary,
        "can_accept": can_accept,
        "outcome": candidate.outcome,
        # Existing public contract has no questions field. Preserve clarification
        # questions in its reasons array rather than silently dropping them.
        "reasons": [*candidate.reasons, *("待补充：" + q for q in candidate.questions)],
        "changes": changes,
        "capacity": {
            "required_remaining_minutes": total_required,
            "available_minutes": total_available,
            "deficit_minutes": deficit,
            "conflicts": conflicts,
        },
    }


# ---------------- 草案生命周期 ----------------

async def generate_proposal(
    db: Session,
    goal_id: str,
    payload: ProposalGenerate,
) -> tuple[dict, int]:
    goals_service.check_base_revision(db, payload.base_revision)
    goal = db.scalar(select(Goal).where(Goal.id == goal_id))
    if goal is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})

    today = server_now().date()
    planner = get_workspace_planner(get_settings(),db)
    from app.services.experiences import get_applicable_experiences
    experiences = [e for e in get_applicable_experiences(db)
                   if e["goal_id"] in (None, goal.id)] if payload.use_experiences else []

    def add_experiences(context):
        if experiences:
            import json
            context["experiences"] = experiences
            context["goal"]["description"] += ("\n可供参考的用户已确认并启用经验：" +
                json.dumps([{k:e[k] for k in ("id","title","applicability","lesson","limitations")}
                            for e in experiences], ensure_ascii=False) +
                "\n仅在确实适用并采用时，在 reasons 中写明[经验ID=真实编号]和采用理由；未采用不写。"
                "经验不能覆盖任务必需内容、容量、截止日或用户要求。")
        return context

    if payload.kind == "initial":
        if goal.status != "draft":
            raise ConflictError(
                "INITIAL_PLAN_EXISTS", "目标已有正式计划，不能再次生成初始计划。"
            )
        context = add_experiences(_build_context(db, goal, today))
        # 等待远程模型前释放读事务
        db.rollback()
        try:
            candidate = await planner.generate_initial_plan(context)
        finally:
            if hasattr(planner,"aclose"):
                await planner.aclose()
        db.expire_all()
        goals_service.check_base_revision(db, payload.base_revision)
        goal = db.get(Goal, goal_id)
        if goal is None:
            raise NotFoundError("目标不存在。")
        if goal.status != "draft" or server_now().date() != today:
            raise ConflictError(
                "REVISION_CONFLICT", "生成期间目标状态或日期已变化，请重新生成。"
            )
        budget_rows = db.scalars(select(AvailabilityDay)).all()
        budget_map = {row.day_date: row.available_minutes for row in budget_rows}
        occ_now, unknown_now = _occupancy_map(db)
        assembled = _assemble_payload(
            candidate=candidate,
            goal=goal,
            base_revision=payload.base_revision,
            provider=planner.provider_name,
            today=today,
            budget_map=budget_map,
            occupancy=occ_now,
            unknown=unknown_now,
        )
    else:  # adjust
        if goal.status != "active":
            raise ValidationAppError("仅已确认正式计划的目标才能生成调整草案。")
        context = add_experiences(_build_adjust_context(db, goal, today))
        db.rollback()
        try:
            candidate = await planner.generate_adjustment_plan(context)
        except NotImplementedError:
            raise ExternalFailureError("当前适配器尚未支持调整链路。") from None
        finally:
            if hasattr(planner,"aclose"):
                await planner.aclose()
        db.expire_all()
        goals_service.check_base_revision(db, payload.base_revision)
        goal = db.get(Goal, goal_id)
        if (
            goal is None
            or goal.status != "active"
            or server_now().date() != today
        ):
            raise ConflictError(
                "REVISION_CONFLICT", "生成期间目标状态或日期已变化，请重新生成。"
            )
        budget_rows = db.scalars(select(AvailabilityDay)).all()
        budget_map = {row.day_date: row.available_minutes for row in budget_rows}
        # 按真实任务编号（而非标题）建立本目标任务索引
        existing_by_id = {
            t.id: t
            for t in db.scalars(
                select(Task).where(Task.goal_id == goal.id)
            )
        }
        unfinished_ids = {
            t.id for t in existing_by_id.values()
            if t.execution_status != "done"
        }
        date_overrides: dict[str, date | None] = {}
        changes: list[dict] = []
        referenced: list[str] = []
        for internal in candidate.tasks:
            if not internal.task_id:
                raise ExternalFailureError(
                    "调整候选未携带真实任务编号，未保存草案。"
                )
            # 伪造编号或其他目标编号：本目标索引中查无此任务
            current = existing_by_id.get(internal.task_id)
            if current is None:
                raise ExternalFailureError(
                    "调整候选引用了不存在或不属于本目标的任务编号，未保存草案。"
                )
            if current.execution_status == "done":
                raise ConflictError(
                    "DONE_PROTECTED",
                    "不能调整已完成任务。",
                    {"task_id": current.id},
                )
            referenced.append(current.id)
            before = task_to_dict(current)
            after = {
                **before,
                "scheduled_date": str(internal.scheduled_date),
            }
            date_overrides[current.id] = internal.scheduled_date
            changes.append({
                "operation": "update",
                "task_id": current.id,
                "before": before,
                "after": after,
                "reason": payload.instruction or "调整排期",
            })

        # 重复编号：同一任务不能被调整两次
        if len(set(referenced)) != len(referenced):
            raise ExternalFailureError(
                "调整候选存在重复任务编号，未保存草案。"
            )
        # 遗漏：整体重排必须覆盖全部未完成任务
        if candidate.outcome == "feasible" and unfinished_ids - set(referenced):
            raise ExternalFailureError(
                "调整候选遗漏了部分未完成任务，未保存草案。"
            )
        capacity, conflicts = _adjust_capacity(
            db, goal, date_overrides, today, budget_map
        )
        can_accept = candidate.outcome == "feasible" and not conflicts
        assembled = {
            "summary": candidate.summary,
            "can_accept": can_accept,
            "outcome": candidate.outcome,
            "reasons": [*candidate.reasons, *("待补充：" + q for q in candidate.questions)],
            "changes": changes,
            "capacity": capacity,
        }

    proposal_id = str(uuid.uuid4())
    allowed = {e["id"]:e for e in experiences}
    refs = {}
    for reason in candidate.reasons:
        for ref_id in re.findall(r"\[经验ID=([^\]]+)\]", reason):
            if ref_id not in allowed:
                raise ExternalFailureError("候选引用了未提供或未启用的经验。")
            refs[ref_id] = {"experience_id":ref_id,"title":allowed[ref_id]["title"],
                            "application_reason":reason}
    proposal_data = {
        "id": proposal_id,
        "goal_id": goal.id,
        "kind": payload.kind,
        "status": "pending",
        "base_revision": payload.base_revision,
        "provider": planner.provider_name,
        "created_at": server_now(),
        "applied_revision": None,
        "experience_references": list(refs.values()),
        **assembled,
    }
    try:
        PublicPlanProposal.model_validate(proposal_data)
    except ValidationError:
        raise ExternalFailureError("候选无法映射为共享草案契约；未保存草案。") from None
    db.add(
        PlanProposal(
            id=proposal_id,
            goal_id=goal.id,
            kind=payload.kind,
            status="pending",
            base_revision=payload.base_revision,
            outcome=candidate.outcome,
            payload=proposal_data,
        )
    )
    db.commit()  # 生成候选不提升 revision
    return proposal_data, workspace.get_revision(db)


def _get_record(db: Session, proposal_id: str) -> PlanProposal:
    record = db.scalar(
        select(PlanProposal).where(PlanProposal.id == proposal_id)
    )
    if record is None:
        raise NotFoundError("草案不存在。", {"proposal_id": proposal_id})
    return record


def get_proposal(db: Session, proposal_id: str) -> dict:
    return _get_record(db, proposal_id).payload


def _revalidate_for_accept(db: Session, record: PlanProposal) -> None:
    """接受前用最新 DB 重新核对逐日容量。"""
    budget_rows = db.scalars(select(AvailabilityDay)).all()
    budget_map = {row.day_date: row.available_minutes for row in budget_rows}
    occupancy, unknown = _occupancy_map(db)
    goal = db.get(Goal, record.goal_id)
    if goal is None or goal.status != "draft":
        raise ConflictError("INITIAL_PLAN_EXISTS", "目标状态已变化，请刷新。")

    day_load: dict[date, int] = defaultdict(int)
    for change in record.payload["changes"]:
        day = date.fromisoformat(change["after"]["scheduled_date"])
        day_load[day] += change["after"]["estimated_minutes"]

    for day, load in day_load.items():
        if not server_now().date() <= day <= goal.deadline:
            raise ConflictError("DATE_OUT_OF_RANGE", "草案日期已过期或超出截止日，请重新生成。")
        # 接受时该日仍有剩余量未知的任务，不能接受
        if unknown.get(day):
            raise ConflictError(
                "WORKLOAD_UNKNOWN",
                f"日期 {day} 存在剩余量未知的任务，请先澄清后再接受。",
                {"date": str(day)},
            )
        if load + occupancy.get(day, 0) > budget_map.get(day, 0):
            raise ConflictError(
                "CAPACITY_CONFLICT",
                f"接受时复核发现日期 {day} 已超过共享容量，请刷新后重新生成。",
                {"date": str(day)},
            )


def _accept_adjustment(
    db: Session, record: PlanProposal, payload: AcceptInput
) -> tuple[dict, int]:
    """接受调整草案：仅更新未完成任务日期，不创建/删除任务，不改变目标状态。"""
    current_revision = workspace.get_revision(db)
    if payload.base_revision != current_revision or record.base_revision != current_revision:
        raise ConflictError(
            "REVISION_CONFLICT",
            "草案版本过期，请刷新后重新生成。",
            {"current_revision": current_revision},
        )
    goals_service.check_base_revision(db, current_revision)
    if not record.payload.get("can_accept"):
        raise ValidationAppError("该调整草案不可接受，请查看容量冲突说明。")

    goal = db.get(Goal, record.goal_id)
    budget_rows = db.scalars(select(AvailabilityDay)).all()
    budget_map = {row.day_date: row.available_minutes for row in budget_rows}

    date_overrides: dict[str, date | None] = {}
    for change in record.payload["changes"]:
        task = db.get(Task, change["task_id"])
        if task is None or task.execution_status == "done":
            raise ConflictError(
                "DONE_PROTECTED", "调整期间任务状态已变化，请刷新后重新生成。"
            )
        new_date = date.fromisoformat(change["after"]["scheduled_date"])
        date_overrides[task.id] = new_date
        task.scheduled_date = new_date

    # 接受前用最新 DB 再次复核容量
    _, conflicts = _adjust_capacity(
        db, goal, date_overrides, server_now().date(), budget_map
    )
    if conflicts:
        raise ConflictError(
            "CAPACITY_CONFLICT", "接受时复核发现容量冲突，请刷新后重新生成。"
        )

    new_revision = workspace.bump_revision(db)
    from app.services.experiences import apply_references_on_accept
    apply_references_on_accept(db, [r["experience_id"] for r in record.payload.get("experience_references", [])])
    db.add(
        ChangeRecord(
            goal_id=goal.id,
            kind="adjustment_accepted",
            summary=record.payload["summary"],
            payload={"proposal_id": record.id, "revision": new_revision},
        )
    )

    record.status = "accepted"
    record.applied_at = server_now()
    record.payload = {
        **record.payload,
        "status": "accepted",
        "applied_revision": new_revision,
    }
    db.commit()
    return (
        {
            "proposal": record.payload,
            "goal_detail": goals_service.get_goal_detail(db, goal.id),
        },
        new_revision,
    )


def accept_proposal(
    db: Session,
    proposal_id: str,
    payload: AcceptInput,
) -> tuple[dict, int]:
    record = _get_record(db, proposal_id)
    if record.status != "pending":
        raise ConflictError(
            "PROPOSAL_NOT_PENDING",
            f"草案当前状态为 {record.status}，无法接受。",
            {"status": record.status},
        )

    # 调整草案走独立的 update 事务；初始草案走下面的 create 事务
    if record.kind == "adjust":
        return _accept_adjustment(db, record, payload)

    current_revision = workspace.get_revision(db)
    # 幂等/版本核对：调用方版本与草案基线都必须等于当前 revision
    if payload.base_revision != current_revision or record.base_revision != current_revision:
        raise ConflictError(
            "REVISION_CONFLICT",
            "草案生成后数据已变化或版本过期，请刷新后重新生成。",
            {"current_revision": current_revision},
        )
    goals_service.check_base_revision(db, current_revision)
    db.refresh(record)
    if record.status != "pending":
        raise ConflictError("PROPOSAL_NOT_PENDING", "草案已由另一操作处理，请刷新。")
    if not record.payload.get("can_accept"):
        raise ValidationAppError(
            "该草案不可接受，请查看容量冲突或缺口说明。"
        )

    _revalidate_for_accept(db, record)

    goal = db.scalar(select(Goal).where(Goal.id == record.goal_id))
    task_count = 0
    for change in record.payload["changes"]:
        after = change["after"]
        db.add(
            Task(
                id=after["id"],
                goal_id=goal.id,
                title=after["title"],
                estimated_minutes=after["estimated_minutes"],
                remaining_minutes=after["remaining_minutes"],
                execution_status="todo",
                # JSON 快照读回后日期为字符串，需转回 date 对象
                scheduled_date=date.fromisoformat(after["scheduled_date"]),
                required=after["required"],
                notes=after["notes"],
            )
        )
        task_count += 1

    goal.status = "active"
    from app.services.experiences import apply_references_on_accept
    apply_references_on_accept(db, [r["experience_id"] for r in record.payload.get("experience_references", [])])
    new_revision = workspace.bump_revision(db)
    db.add(
        ChangeRecord(
            goal_id=goal.id,
            kind="initial_plan_accepted",
            summary=record.payload["summary"],
            payload={"proposal_id": record.id, "task_count": task_count, "revision": new_revision},
        )
    )

    record.status = "accepted"
    record.applied_at = server_now()
    # Plain JSON columns do not track in-place mutations.
    record.payload = {**record.payload, "status": "accepted", "applied_revision": new_revision}
    db.commit()

    return (
        {
            "proposal": record.payload,
            "goal_detail": goals_service.get_goal_detail(db, goal.id),
        },
        new_revision,
    )


def reject_proposal(
    db: Session,
    proposal_id: str,
    payload: RejectInput,
) -> tuple[dict, int]:
    record = _get_record(db, proposal_id)
    if record.status != "pending":
        raise ConflictError(
            "PROPOSAL_NOT_PENDING",
            f"草案当前状态为 {record.status}，无法拒绝。",
            {"status": record.status},
        )
    rejected_payload = {**record.payload, "status": "rejected"}
    changed = db.execute(update(PlanProposal).where(
        PlanProposal.id == record.id, PlanProposal.status == "pending"
    ).values(status="rejected", payload=rejected_payload).execution_options(synchronize_session=False))
    if changed.rowcount != 1:
        raise ConflictError("PROPOSAL_NOT_PENDING", "草案已由另一操作处理，请刷新。")
    db.commit()  # 拒绝不提升 revision
    return (
        rejected_payload,
        workspace.get_revision(db),
    )


# ---------------- 草案编辑（PATCH）与调整容量重算 ----------------

def _adjust_capacity(
    db: Session,
    goal: Goal,
    date_overrides: dict[str, date | None],
    today: date,
    budget_map: dict[date, int],
) -> tuple[dict, list[dict]]:
    """按调整后的日期重算负载、冲突与总量（不改变数据）。

    本目标待重排，占用先释放；其他目标的确定/未知占用都纳入核对，
    显示的可用时间也扣除其他目标占用。remaining 为 None 不当 0。
    """
    tasks = db.scalars(
        select(Task).where(
            Task.goal_id == goal.id, Task.execution_status != "done"
        )
    ).all()
    # 其他目标的确定占用与未知占用（排除本目标）
    other_occ, other_unknown = _occupancy_map(
        db, exclude_goal_id=goal.id
    )

    effective: dict[str, date | None] = {}
    day_load: dict[date, int] = defaultdict(int)
    day_unknown: dict[date, list[str]] = defaultdict(list)
    total_required = 0
    for task in tasks:
        d = date_overrides.get(task.id, task.scheduled_date)
        effective[task.id] = d
        if task.remaining_minutes is None:
            # 未知剩余量：不计入确定数字，单独标记，不能当 0
            if d is not None:
                day_unknown[d].append(task.id)
        else:
            total_required += task.remaining_minutes
            if d is not None:
                day_load[d] += task.remaining_minutes

    conflicts: list[dict] = []
    all_days = set(day_load) | set(day_unknown) | {
        d for d in set(other_occ) | set(other_unknown) if today <= d <= goal.deadline
    }
    for task in tasks:
        if effective[task.id] is None:
            conflicts.append({"code":"UNSCHEDULED_TASK", "message":"未完成任务缺少排期。",
                              "task_ids":[task.id]})
    for day in sorted(all_days):
        ids = [tid for tid, d in effective.items() if d == day]
        if day < today or day > goal.deadline:
            conflicts.append({
                "code": "DATE_OUT_OF_RANGE",
                "message": f"日期 {day} 超出当前日期到截止日的范围。",
                "task_ids": ids,
                "date": str(day),
            })
        # 未知占用（本目标或其他目标）：无法核对容量，拦截
        unknown_ids = list(day_unknown.get(day, [])) + list(
            other_unknown.get(day, [])
        )
        if unknown_ids:
            conflicts.append({
                "code": "WORKLOAD_UNKNOWN",
                "message": (
                    f"日期 {day} 存在剩余量未知的任务，无法核对容量，"
                    "请先澄清剩余分钟。"
                ),
                "task_ids": unknown_ids,
                "date": str(day),
            })
        load = day_load.get(day, 0)
        used = other_occ.get(day, 0)
        if load + used > budget_map.get(day, 0):
            conflicts.append({
                "code": "DAILY_CAPACITY_EXCEEDED",
                "message": (
                    f"日期 {day} 排期 {load + used} 分钟，超过预算 "
                    f"{budget_map.get(day, 0)} 分钟（含其他目标占用）。"
                ),
                "task_ids": ids,
                "date": str(day),
            })

    # 可用时间同样扣除其他目标的确定占用
    total_available = sum(
        max(0, budget_map.get(d, 0) - other_occ.get(d, 0))
        for d in budget_map if today <= d <= goal.deadline
    )
    capacity = {
        "required_remaining_minutes": total_required,
        "available_minutes": total_available,
        "deficit_minutes": max(0, total_required - total_available),
        "conflicts": conflicts,
    }
    return capacity, conflicts


def patch_proposal(
    db: Session,
    proposal_id: str,
    payload: ProposalPatch,
) -> tuple[dict, int]:
    """编辑 pending 草案：initial 用 initial_tasks，adjust 用 adjustments，整体重建快照。"""
    goals_service.check_base_revision(db, payload.base_revision)
    record = _get_record(db, proposal_id)
    if record.status != "pending":
        raise ConflictError(
            "PROPOSAL_NOT_PENDING",
            f"草案当前状态为 {record.status}，无法编辑。",
            {"status": record.status},
        )

    goal = db.get(Goal, record.goal_id)
    today = server_now().date()
    budget_rows = db.scalars(select(AvailabilityDay)).all()
    budget_map = {row.day_date: row.available_minutes for row in budget_rows}

    if record.kind == "initial":
        # initial 仅接受 initial_tasks，且不可夹带 adjustments
        if payload.initial_tasks is None or payload.adjustments is not None:
            raise ValidationAppError(
                "initial 草案仅接受 initial_tasks，且不可同时提供 adjustments。"
            )
        if any(draft.scheduled_date is None for draft in payload.initial_tasks):
            raise ValidationAppError("请为每个初始候选任务填写安排日期，原候选未修改。")
        internal_tasks = [
            InternalPlannerTask(
                title=draft.title,
                estimated_minutes=draft.estimated_minutes,
                scheduled_date=draft.scheduled_date,
                required=draft.required,
                notes=draft.notes,
            )
            for draft in payload.initial_tasks
        ]
        candidate = InternalPlanCandidate(
            outcome="feasible",
            summary=record.payload.get("summary", "初始计划（已编辑）。"),
            reasons=[],
            questions=[],
            tasks=internal_tasks,
            total_required_minutes=sum(
                draft.estimated_minutes for draft in payload.initial_tasks
            ),
        )
        occ_patch, unknown_patch = _occupancy_map(db)
        reassembled = _assemble_payload(
            candidate=candidate,
            goal=goal,
            base_revision=payload.base_revision,
            provider=record.payload.get("provider", "mock"),
            today=today,
            budget_map=budget_map,
            occupancy=occ_patch,
            unknown=unknown_patch,
        )
        new_payload = {
            **record.payload,
            **reassembled,
            "base_revision": payload.base_revision,
        }
    else:
        # adjust 仅接受 adjustments，且不可夹带 initial_tasks
        if payload.adjustments is None or payload.initial_tasks is not None:
            raise ValidationAppError(
                "adjust 草案仅接受 adjustments，且不可同时提供 initial_tasks。"
            )
        date_overrides: dict[str, date | None] = {}
        changes: list[dict] = []
        for adjustment in payload.adjustments:
            task = db.get(Task, adjustment.task_id)
            if task is None or task.goal_id != goal.id:
                raise NotFoundError(
                    "调整任务不存在。", {"task_id": adjustment.task_id}
                )
            if task.execution_status == "done":
                raise ConflictError(
                    "DONE_PROTECTED",
                    "不能调整已完成任务。",
                    {"task_id": task.id},
                )
            before = task_to_dict(task)
            after = {
                **before,
                "scheduled_date": (
                    str(adjustment.scheduled_date)
                    if adjustment.scheduled_date is not None
                    else None
                ),
            }
            date_overrides[task.id] = adjustment.scheduled_date
            changes.append({
                "operation": "update",
                "task_id": task.id,
                "before": before,
                "after": after,
                "reason": "调整排期",
            })

        capacity, conflicts = _adjust_capacity(
            db, goal, date_overrides, today, budget_map
        )
        can_accept = not conflicts
        new_payload = {
            **record.payload,
            "changes": changes,
            "capacity": capacity,
            "can_accept": can_accept,
            "base_revision": payload.base_revision,
        }

    # 整体赋值保存（JSON 列不追踪原地修改）；编辑不提升 revision
    record.payload = new_payload
    db.commit()
    return new_payload, workspace.get_revision(db)
