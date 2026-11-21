"""通用响应模型：Meta、DayBudget、Ack、错误体。"""
from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

Provider = Literal["none", "mock", "agentarts", "custom"]
ProposalProvider = Literal["mock", "agentarts", "custom"]


class Meta(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_id: str
    revision: int = Field(ge=0)
    provider: Provider
    simulated: bool
    server_time: datetime


class DayBudget(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: date
    available_minutes: int = Field(ge=0, le=1440)


class AvailabilityPatch(BaseModel):
    """共享预算覆盖更新：显式确认后整体 upsert。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    days: list[DayBudget] = Field(min_length=1, max_length=366)


class ErrorBody(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=1, max_length=100)
    message: str = Field(min_length=1, max_length=1000)
    details: dict | None = None


class ErrorResponse(BaseModel):
    model_config = ConfigDict(extra="forbid")

    error: ErrorBody
    meta: Meta


class Ack(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ok: bool
    message: str
