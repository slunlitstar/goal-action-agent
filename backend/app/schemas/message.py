"""会话消息相关模型，对齐 openapi 的 Message / ChatTurn / ChatInput。"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from app.schemas.common import DayBudget
from app.schemas.feedback import FeedbackSuggestion


class Message(BaseModel):
    """对外消息（仅在留存开启时持久化与返回）。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    goal_id: str
    role: Literal["user", "assistant"]
    content: str = Field(max_length=16000)
    created_at: datetime


class ChatInput(BaseModel):
    """聊天提交；task_id 用于定位上下文，可空。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    text: str = Field(min_length=1, max_length=4000)
    task_id: str | None = None


class ChatTurn(BaseModel):
    """本轮理解结果：普通回复与各类待确认卡，不直接写业务事实。"""

    model_config = ConfigDict(extra="forbid")

    reply: str = Field(min_length=1, max_length=16000)
    clarification: str | None = None
    feedback_suggestion: FeedbackSuggestion | None = None
    availability_suggestion: list[DayBudget] = []
    proposal_id: str | None = None
    history_stored: bool
