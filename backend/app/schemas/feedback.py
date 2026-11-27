"""任务反馈相关模型，对齐 openapi 的 FeedbackInput/FeedbackRecord/FeedbackSuggestion。"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

# 任务执行状态（含反馈态）
FeedbackStatus = Literal["todo", "partial", "done", "blocked", "unknown"]


class FeedbackInput(BaseModel):
    """用户提交的任务反馈；remaining 与 spent 分开，不互相推算。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    execution_status: FeedbackStatus
    remaining_minutes: int | None = Field(default=None, ge=0, le=1440)
    spent_minutes: int | None = Field(default=None, ge=0, le=1440)
    note: str = Field(default="", max_length=2000)
    is_correction: bool

    # partial 必须明确给出剩余量且 >0；Pydantic 自动校验，非法输入返回 422
    @model_validator(mode="after")
    def _check_partial(self):
        if self.execution_status == "partial" and not (
            self.remaining_minutes is not None
            and self.remaining_minutes > 0
        ):
            raise ValueError(
                "partial 必须提供大于 0 的 remaining_minutes。"
            )
        return self


class FeedbackRecord(BaseModel):
    """持久化后的反馈记录（对外）。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    task_id: str
    execution_status: FeedbackStatus
    remaining_minutes: int | None
    spent_minutes: int | None
    note: str
    is_correction: bool
    created_at: datetime


class FeedbackSuggestion(BaseModel):
    """聊天中给出的反馈建议（待用户确认，不直接写库）。"""

    model_config = ConfigDict(extra="forbid")

    task_id: str
    execution_status: FeedbackStatus
    remaining_minutes: int | None = None
    spent_minutes: int | None = None
    note: str = ""
    needs_clarification: bool
