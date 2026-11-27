"""目标相关模型：Goal、GoalCreate、GoalPatch、GoalDetail。"""
from __future__ import annotations

from typing import Literal

from datetime import date, datetime

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.schemas.common import DayBudget
from app.schemas.proposal import ProposalSummary
from app.schemas.task import Task


class Goal(BaseModel):
    """对外目标对象，对齐 components/schemas/Goal。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=4000)
    deadline: date
    status: str  # draft | active
    created_at: datetime
    updated_at: datetime


class GoalCreate(BaseModel):
    """创建 draft 目标并显式给出每日预算。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    title: str = Field(min_length=1, max_length=120)
    description: str = Field(default="", max_length=4000)
    deadline: date
    available_minutes_by_date: list[DayBudget] = Field(min_length=1, max_length=366)
    replace_existing_budget: bool

    @model_validator(mode="after")
    def unique_budget_dates(self):
        days = [budget.date for budget in self.available_minutes_by_date]
        if len(set(days)) != len(days):
            raise ValueError("每日预算日期不能重复。")
        return self


class GoalPatch(BaseModel):
    """用户编辑目标基础信息；至少含一个可修改字段。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    title: str | None = Field(default=None, max_length=120)
    description: str | None = Field(default=None, max_length=4000)
    deadline: date | None = None


class GoalDetail(BaseModel):
    """目标详情：目标、任务、共享预算与待确认草案。"""

    model_config = ConfigDict(extra="forbid")

    goal: Goal
    tasks: list[Task]
    availability: list[DayBudget]
    pending_proposals: list[ProposalSummary]
class DeleteDraftInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    base_revision: int = Field(ge=0)
    confirm_delete: Literal[True]
