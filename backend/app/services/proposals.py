"""草案服务：生成候选、读取、接受（事务落库）与拒绝。

关键约定（见 03 规则与 B后端交接）：
- 生成只保存候选，不写 Task 表，不提升 revision；
- 模型无权决定 can_accept，后端重算容量与冲突；
- 接受时重新核对 revision 与容量，同一事务创建任务、激活目标、写变更；
- 拒绝只改状态，不动计划，不提升 revision。
"""
from __future__ import annotations

import uuid
from collections import defaultdict
from datetime import date

from sqlalchemy import select, update
from sqlalchemy.orm import Session
from pydantic import ValidationError

from app.adapters.base import InternalPlanCandidate
from app.adapters.factory import get_planner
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
from app.schemas.proposal import AcceptInput, ProposalGenerate, RejectInput, PlanProposal as PublicPlanProposal
from app.services import goals as goals_service, workspace


# ---------------- 上下文构建 ----------------

def _occupancy_map(db: Session) -> dict[date, int]:
    """工作区未完成任务的每日剩余占用（所有目标共享容量）。"""
    occupancy: dict[date, int] = defaultdict(int)
    unfinished = db.scalars(
        select(Task).where(Task.execution_status != "done")
    ).all()
    for task in unfinished:
        if task.scheduled_date is not None:
            occupancy[task.scheduled_date] += task.remaining_minutes
    return occupancy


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
    occupancy = _occupancy_map(db)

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


# ---------------- 候选组装与确定性校验 ----------------

def _assemble_payload(
    candidate: InternalPlanCandidate,
    goal: Goal,
    base_revision: int,
    provider: str,
    today: date,
    budget_map: dict[date, int],
    occupancy: dict[date, int],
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
    if goal.status != "draft":
        raise ConflictError("INITIAL_PLAN_EXISTS", "目标已有正式计划，不能再次生成初始计划。")

    if payload.kind == "adjust":
        # 调整链路在反馈完成后接入，本轮明确不伪造
        raise ValidationAppError(
            "调整草案将在反馈链路完成后接入，本轮先联调初始计划。"
        )

    today = server_now().date()
    context = _build_context(db, goal, today)
    planner = get_planner(get_settings())
    # Release the read transaction before waiting on a remote model.
    db.rollback()
    candidate = await planner.generate_initial_plan(context)

    # The model may have taken seconds: reject stale workspace/date snapshots.
    db.expire_all()
    goals_service.check_base_revision(db, payload.base_revision)
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise NotFoundError("目标不存在。")
    if goal.status != "draft" or server_now().date() != today:
        raise ConflictError("REVISION_CONFLICT", "生成期间目标状态或日期已变化，请重新生成。")

    budget_rows = db.scalars(select(AvailabilityDay)).all()
    budget_map = {row.day_date: row.available_minutes for row in budget_rows}
    assembled = _assemble_payload(
        candidate=candidate,
        goal=goal,
        base_revision=payload.base_revision,
        provider=planner.provider_name,
        today=today,
        budget_map=budget_map,
        occupancy=_occupancy_map(db),
    )

    proposal_id = str(uuid.uuid4())
    proposal_data = {
        "id": proposal_id,
        "goal_id": goal.id,
        "kind": "initial",
        "status": "pending",
        "base_revision": payload.base_revision,
        "provider": planner.provider_name,
        "created_at": server_now(),
        "applied_revision": None,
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
            kind="initial",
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
    occupancy = _occupancy_map(db)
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
        if load + occupancy.get(day, 0) > budget_map.get(day, 0):
            raise ConflictError(
                "CAPACITY_CONFLICT",
                f"接受时复核发现日期 {day} 已超过共享容量，请刷新后重新生成。",
                {"date": str(day)},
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
