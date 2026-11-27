"""日历服务：区间容量、共享占用与未排期任务。

规则（见 03 文档第 5 节）：
- from<=to，区间最多 62 天，超范围 422；
- 共享占用与冲突始终按整个工作区计算，goal_id 只过滤任务显示；
- 已完成任务不计剩余负担但仍显示；未排期任务单列。
"""
from __future__ import annotations

from collections import defaultdict
from datetime import date, timedelta

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.errors import ValidationAppError
from app.db.models import AvailabilityDay, Task
from app.services.serializers import task_to_dict

_MAX_RANGE_DAYS = 62


def _daterange(start: date, end: date):
    """生成 [start, end] 内的连续日期。"""
    current = start
    while current <= end:
        yield current
        current += timedelta(days=1)


def get_calendar(
    db: Session,
    start: date,
    end: date,
    goal_id: str | None,
) -> dict:
    # 区间合法性
    if start > end:
        raise ValidationAppError("from 必须不晚于 to。")
    if (end - start).days + 1 > _MAX_RANGE_DAYS:
        raise ValidationAppError(
            f"日历区间最多 {_MAX_RANGE_DAYS} 天。"
        )

    # 预算映射（区间外不影响，但读取全部便于对齐）
    budget_rows = db.scalars(select(AvailabilityDay)).all()
    budget_map = {row.day_date: row.available_minutes for row in budget_rows}

    # 工作区全部任务
    all_tasks = db.scalars(select(Task)).all()

    # 按日期分组；未排期单独收集
    by_date: dict[date | None, list[Task]] = defaultdict(list)
    for task in all_tasks:
        by_date[task.scheduled_date].append(task)

    days: list[dict] = []
    for day in _daterange(start, end):
        day_tasks = by_date.get(day, [])
        # 工作区共享剩余占用（未完成任务；未知剩余按 0 计）
        planned = sum(
            (t.remaining_minutes or 0)
            for t in day_tasks
            if t.execution_status != "done"
        )
        available = budget_map.get(day, 0)

        # 显示任务受 goal_id 过滤
        visible = [
            task_to_dict(t)
            for t in day_tasks
            if goal_id is None or t.goal_id == goal_id
        ]
        days.append({
            "date": day,
            "available_minutes": available,
            "workspace_planned_remaining_minutes": planned,
            "tasks": visible,
            "has_capacity_conflict": planned > available or any(
                t.execution_status != "done" and t.remaining_minutes is None for t in day_tasks),
        })

    # 未排期任务（scheduled_date 为 None），同样受 goal_id 过滤
    unscheduled = [
        task_to_dict(t)
        for t in by_date.get(None, [])
        if goal_id is None or t.goal_id == goal_id
    ]

    return {
        "from": start,
        "to": end,
        "goal_id": goal_id,
        "days": days,
        "unscheduled_tasks": unscheduled,
    }
