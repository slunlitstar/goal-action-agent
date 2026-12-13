"""任务相关模型。"""
from __future__ import annotations

from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ExecutionStatus = Literal["todo", "partial", "done", "blocked", "unknown"]


class Task(BaseModel):
    """对外任务对象，对齐 components/schemas/Task。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    goal_id: str
    title: str = Field(min_length=1, max_length=200)
    estimated_minutes: int = Field(ge=1, le=1440)
    remaining_minutes: int | None = Field(ge=0, le=1440)
    execution_status: ExecutionStatus
    scheduled_date: date | None
    required: bool
    notes: str = Field(default="", max_length=2000)


class TaskDraft(BaseModel):
    """草案内的新任务草稿（尚无任务 ID）。"""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=200)
    estimated_minutes: int = Field(ge=1, le=1440)
    scheduled_date: date | None
    required: bool
    notes: str = Field(default="", max_length=2000)


class TaskPatch(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    base_revision: int = Field(ge=0)
    title: str = Field(min_length=1, max_length=200)


class TaskChange(BaseModel):
    """变化前后对照。before 来自服务器当前数据，不信任客户端。"""

    model_config = ConfigDict(extra="forbid")

    operation: Literal["create", "update"]
    task_id: str
    before: Task | None
    after: Task
    reason: str = Field(min_length=1, max_length=1000)
