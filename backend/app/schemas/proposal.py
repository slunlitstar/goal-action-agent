"""草案相关模型：Capacity、PlanProposal、生成/接受/拒绝/补丁输入。"""
from __future__ import annotations

from datetime import date as date_type, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import ProposalProvider
from app.schemas.task import TaskChange, TaskDraft

ProposalKind = Literal["initial", "adjust"]
ProposalStatus = Literal["pending", "accepted", "rejected"]
Outcome = Literal["feasible", "infeasible", "needs_clarification"]


class ValidationConflict(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=100)
    message: str = Field(min_length=1, max_length=1000)
    task_ids: list[str]
    # 字段名 date 与日期类型同名，用别名 date_type 避免类命名空间冲突
    date: date_type | None = None


class Capacity(BaseModel):
    model_config = ConfigDict(extra="forbid")

    required_remaining_minutes: int = Field(ge=0)
    available_minutes: int = Field(ge=0)
    deficit_minutes: int = Field(ge=0)
    conflicts: list[ValidationConflict]


class ProposalSummary(BaseModel):
    """草案摘要，用于列表与待确认项。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    goal_id: str
    kind: ProposalKind
    status: ProposalStatus
    base_revision: int = Field(ge=0)
    summary: str = Field(min_length=1, max_length=2000)
    can_accept: bool


class PlanProposal(BaseModel):
    """完整草案，对齐 components/schemas/PlanProposal。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    goal_id: str
    kind: ProposalKind
    status: ProposalStatus
    base_revision: int = Field(ge=0)
    summary: str = Field(min_length=1, max_length=2000)
    can_accept: bool
    outcome: Outcome
    reasons: list[Annotated[str, Field(min_length=1, max_length=1000)]]
    changes: list[TaskChange]
    capacity: Capacity
    provider: ProposalProvider
    created_at: datetime
    applied_revision: int | None = Field(default=None, ge=0)
    experience_references: list[dict[str, str]] = Field(default_factory=list)


class ProposalGenerate(BaseModel):
    """生成草案请求。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    kind: ProposalKind
    instruction: str | None = Field(default=None, max_length=4000)
    use_experiences: bool = True


class AcceptInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)


class RejectInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    reason: str | None = Field(default=None, max_length=1000)


class Adjustment(BaseModel):
    """调整草案中仅允许修改未完成任务的排期。"""

    model_config = ConfigDict(extra="forbid")

    task_id: str
    scheduled_date: date_type | None


class ProposalPatch(BaseModel):
    """initial 仅 initial_tasks，adjust 仅 adjustments，必须匹配草案 kind。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    initial_tasks: list[TaskDraft] | None = Field(default=None, max_length=100)
    adjustments: list[Adjustment] | None = Field(default=None, max_length=100)
