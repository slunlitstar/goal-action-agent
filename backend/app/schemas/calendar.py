"""日历相关模型，对齐 openapi 的 CalendarDay / CalendarData。"""
from __future__ import annotations

from datetime import date

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.task import Task


class CalendarDay(BaseModel):
    """单日日历：共享预算、工作区已排剩余分钟、当前视图任务与冲突标记。"""

    model_config = ConfigDict(extra="forbid")

    date: date
    available_minutes: int = Field(ge=0, le=1440)
    workspace_planned_remaining_minutes: int = Field(ge=0)
    tasks: list[Task]
    has_capacity_conflict: bool


class CalendarData(BaseModel):
    """日历区间数据；goal_id 仅过滤任务显示，容量仍为工作区共享。"""

    model_config = ConfigDict(extra="forbid")

    from_: date = Field(serialization_alias="from", validation_alias="from")
    to: date
    goal_id: str | None = None
    days: list[CalendarDay]
    unscheduled_tasks: list[Task]
