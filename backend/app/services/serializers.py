"""ORM 模型 → 对外 dict 序列化。

SQLite 读回的时间可能是 naive，统一附加 Asia/Shanghai 后再输出，保证 RFC3339。
"""
from __future__ import annotations

from datetime import datetime
from zoneinfo import ZoneInfo

from app.db.models import (
    AvailabilityDay,
    Goal,
    PlanProposal,
    Task,
)
from app.core.meta import TIMEZONE_NAME

_TZ = ZoneInfo(TIMEZONE_NAME)


def _aware(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=_TZ)
    return dt


def goal_to_dict(goal: Goal) -> dict:
    return {
        "id": goal.id,
        "title": goal.title,
        "description": goal.description,
        "deadline": goal.deadline,
        "status": goal.status,
        "created_at": _aware(goal.created_at),
        "updated_at": _aware(goal.updated_at),
    }


def task_to_dict(task: Task) -> dict:
    return {
        "id": task.id,
        "goal_id": task.goal_id,
        "title": task.title,
        "estimated_minutes": task.estimated_minutes,
        "remaining_minutes": task.remaining_minutes,
        "execution_status": task.execution_status,
        "scheduled_date": task.scheduled_date,
        "required": task.required,
        "notes": task.notes,
    }


def availability_to_dict(day: AvailabilityDay) -> dict:
    return {
        "date": day.day_date,
        "available_minutes": day.available_minutes,
    }


def proposal_summary_to_dict(proposal: PlanProposal) -> dict:
    return {
        "id": proposal.id,
        "goal_id": proposal.goal_id,
        "kind": proposal.kind,
        "status": proposal.status,
        "base_revision": proposal.base_revision,
        "summary": proposal.payload.get("summary", ""),
        "can_accept": bool(proposal.payload.get("can_accept", False)),
    }
