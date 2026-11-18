"""目标服务：创建、列表、详情与共享预算 upsert。"""
from __future__ import annotations

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.core.errors import ConflictError, NotFoundError, ValidationAppError
from app.core.meta import server_now
from app.db.models import AvailabilityDay, Goal, PlanProposal, WorkspaceState
from app.schemas.goal import GoalCreate
from app.services import workspace
from app.services.serializers import (
    availability_to_dict,
    goal_to_dict,
    proposal_summary_to_dict,
    task_to_dict,
)


def check_base_revision(db: Session, base_revision: int) -> None:
    """核对调用方版本，过期返回 409。"""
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
