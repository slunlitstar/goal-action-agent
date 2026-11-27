"""目标服务：创建、列表、详情与共享预算 upsert。"""
from __future__ import annotations

from sqlalchemy import select, update, delete
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationAppError
from app.core.meta import server_now
from app.db.models import (
    AvailabilityDay,
    ChangeRecord,
    Goal,
    PlanProposal,
    Task,
    WorkspaceState,
)
from app.schemas.common import AvailabilityPatch
from app.schemas.goal import GoalCreate, GoalPatch, DeleteDraftInput
from app.services import workspace
from app.services.serializers import (
    availability_to_dict,
    goal_to_dict,
    proposal_summary_to_dict,
    task_to_dict,
)


def delete_draft(db: Session, goal_id: str, payload: DeleteDraftInput) -> tuple[dict, int]:
    """Delete only an unaccepted draft; shared budgets and saved experiences survive."""
    from app.db.models import Message, Experience, FeedbackRecord
    check_base_revision(db, payload.base_revision)
    goal = db.get(Goal, goal_id)
    if goal is None:
        raise NotFoundError("草稿不存在。")
    if (goal.status != "draft"
            or db.scalar(select(Task.id).where(Task.goal_id == goal_id).limit(1))
            or db.scalar(select(PlanProposal.id).where(PlanProposal.goal_id == goal_id,
                                                       PlanProposal.status == "accepted").limit(1))
            or db.scalar(select(FeedbackRecord.id).where(FeedbackRecord.goal_id == goal_id).limit(1))):
        raise ConflictError("DRAFT_DELETE_FORBIDDEN", "已有正式计划或执行记录，不能作为草稿删除。")
    # Explicitly clean dependent draft rows; do not rely on SQLite FK settings.
    db.execute(delete(Message).where(Message.goal_id == goal_id))
    db.execute(delete(ChangeRecord).where(ChangeRecord.goal_id == goal_id))
    db.execute(delete(PlanProposal).where(PlanProposal.goal_id == goal_id))
    # Detached goal-scoped experience must not become an enabled global rule.
    db.execute(update(Experience).where(Experience.goal_id == goal_id).values(
        goal_id=None, enabled=False, lifecycle_status="inactive"))
    db.execute(delete(Goal).where(Goal.id == goal_id))
    revision = workspace.bump_revision(db)
    db.commit()
    return {"ok": True, "message": "草稿已删除，共享时间预算和已保存经验保留。"}, revision


def check_base_revision(db: Session, base_revision: int) -> None:
    """核对调用方版本，过期返回 409。"""
    # 在当前写事务内确保单行存在（首次写入时创建），随本事务一起提交，
    # 避免行不存在导致条件 UPDATE 匹配 0 行，也避免在事务外惰性创建。
    workspace.ensure_workspace(db)
    current = workspace.get_revision(db)
    # Conditional write also serializes SQLite writers until this transaction ends.
    locked = db.execute(update(WorkspaceState).where(
        WorkspaceState.id == 1, WorkspaceState.revision == base_revision
    ).values(revision=WorkspaceState.revision).execution_options(synchronize_session=False))
    if base_revision != current or locked.rowcount != 1:
        raise ConflictError(
            "REVISION_CONFLICT",
            f"数据版本已过期，请刷新后重试（当前 revision={current}）。",
            {"current_revision": current, "given_revision": base_revision},
        )


def _upsert_budgets(
    db: Session,
    budgets,
    replace_existing: bool,
) -> None:
    """共享预算全局一份：同日期不同值且未声明覆盖时返回 BUDGET_CONFLICT。"""
    existing = {row.day_date: row for row in db.scalars(select(AvailabilityDay))}
    for budget in budgets:
        row = existing.get(budget.date)
        if row is None:
            db.add(
                AvailabilityDay(
                    day_date=budget.date,
                    available_minutes=budget.available_minutes,
                )
            )
        elif row.available_minutes != budget.available_minutes and not replace_existing:
            raise ConflictError(
                "BUDGET_CONFLICT",
                f"日期 {budget.date} 已有不同的共享预算，确认后才能覆盖。",
                {"date": str(budget.date)},
            )
        else:
            row.available_minutes = budget.available_minutes


def create_goal(db: Session, payload: GoalCreate) -> tuple[dict, int]:
    """创建 draft 目标与预算，事务提交并 +1 revision。"""
    check_base_revision(db, payload.base_revision)

    # 预算日期不能晚于截止日
    for budget in payload.available_minutes_by_date:
        if budget.date > payload.deadline:
            raise ValidationAppError(
                "预算日期不能晚于目标截止日期。",
                {"date": str(budget.date), "deadline": str(payload.deadline)},
            )

    goal = Goal(
        title=payload.title,
        description=payload.description,
        deadline=payload.deadline,
        status="draft",
    )
    db.add(goal)
    db.flush()  # 拿到 goal.id

    _upsert_budgets(db, payload.available_minutes_by_date, payload.replace_existing_budget)
    new_revision = workspace.bump_revision(db)
    db.commit()

    return get_goal_detail(db, goal.id), new_revision


def list_goals(db: Session) -> list[dict]:
    goals = db.scalars(select(Goal).order_by(Goal.created_at)).all()
    return [goal_to_dict(goal) for goal in goals]


def get_goal_detail(db: Session, goal_id: str) -> dict:
    """重新查询并组装 GoalDetail，保证首页/详情/日历同源。"""
    goal = db.scalar(select(Goal).where(Goal.id == goal_id))
    if goal is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})

    from app.db.models import Task
    task_rows = db.scalars(
        select(Task).where(Task.goal_id == goal_id).order_by(Task.scheduled_date, Task.created_at)
    ).all()

    # 仅返回与该目标相关日期区间内的共享预算（截止日及之前）
    budget_rows = db.scalars(
        select(AvailabilityDay)
        .where(AvailabilityDay.day_date <= goal.deadline)
        .order_by(AvailabilityDay.day_date)
    ).all()

    pending = db.scalars(
        select(PlanProposal)
        .where(PlanProposal.goal_id == goal_id, PlanProposal.status == "pending")
    ).all()

    return {
        "goal": goal_to_dict(goal),
        "tasks": [task_to_dict(t) for t in task_rows],
        "availability": [availability_to_dict(d) for d in budget_rows],
        "pending_proposals": [proposal_summary_to_dict(p) for p in pending],
    }


def update_goal(
    db: Session, goal_id: str, payload: GoalPatch
) -> tuple[dict, int]:
    """编辑目标基础信息（标题/描述/截止日），返回更新后的 GoalDetail。"""
    check_base_revision(db, payload.base_revision)
    goal = db.scalar(select(Goal).where(Goal.id == goal_id))
    if goal is None:
        raise NotFoundError("目标不存在。", {"goal_id": goal_id})

    today = server_now().date()
    edited: list[str] = []

    if payload.title is not None:
        goal.title = payload.title
        edited.append("title")
    if payload.description is not None:
        goal.description = payload.description
        edited.append("description")
    if payload.deadline is not None:
        # 硬截止校验：不早于当前日期，也不早于已有任务的最晚排期
        if payload.deadline < today:
            raise ValidationAppError(
                "截止日期不能早于当前日期。",
                {"today": str(today), "deadline": str(payload.deadline)},
            )
        latest_task_date = db.scalar(
            select(Task.scheduled_date)
            .where(Task.goal_id == goal_id, Task.scheduled_date.is_not(None))
            .order_by(Task.scheduled_date.desc())
            .limit(1)
        )
        if latest_task_date is not None and payload.deadline < latest_task_date:
            raise ValidationAppError(
                "截止日期不能早于已有任务的排期。",
                {
                    "latest_task_date": str(latest_task_date),
                    "deadline": str(payload.deadline),
                },
            )
        goal.deadline = payload.deadline
        edited.append("deadline")

    if not edited:
        raise ValidationAppError("没有需要更新的字段。")

    db.add(
        ChangeRecord(
            goal_id=goal.id,
            kind="goal_edited",
            summary=f"目标信息已更新：{goal.title}",
            payload={"edited_fields": edited},
        )
    )
    new_revision = workspace.bump_revision(db)
    db.commit()
    return get_goal_detail(db, goal.id), new_revision


def update_availability(
    db: Session, payload: AvailabilityPatch
) -> tuple[dict, int]:
    """覆盖更新共享预算（显式确认），返回更新后的全部 data.days。"""
    check_base_revision(db, payload.base_revision)
    today = server_now().date()

    seen: set = set()
    for budget in payload.days:
        if budget.date in seen:
            raise ValidationAppError(
                "每日预算日期不能重复。", {"date": str(budget.date)}
            )
        seen.add(budget.date)
        if budget.date < today:
            raise ValidationAppError(
                "不能修改当前日期之前的预算。", {"date": str(budget.date)}
            )

    # 显式确认的覆盖：直接 upsert，不再抛 BUDGET_CONFLICT
    existing = {row.day_date: row for row in db.scalars(select(AvailabilityDay))}
    for budget in payload.days:
        row = existing.get(budget.date)
        if row is None:
            db.add(
                AvailabilityDay(
                    day_date=budget.date,
                    available_minutes=budget.available_minutes,
                )
            )
        else:
            row.available_minutes = budget.available_minutes

    db.add(
        ChangeRecord(
            goal_id=None,
            kind="budget_edited",
            summary=f"共享预算已更新 {len(seen)} 天。",
            payload={"days": [str(d) for d in sorted(seen)]},
        )
    )
    new_revision = workspace.bump_revision(db)
    db.commit()

    rows = db.scalars(
        select(AvailabilityDay).order_by(AvailabilityDay.day_date)
    ).all()
    return {"days": [availability_to_dict(r) for r in rows]}, new_revision
