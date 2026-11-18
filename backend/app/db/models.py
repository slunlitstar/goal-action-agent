"""ORM 模型定义。

字段对齐 contracts/openapi.json 的业务对象；模型不直接给 AI 写权限。
全局 revision 由 workspace_state 单行维护，任何业务写在事务内 +1。
"""
from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import JSON, Boolean, Date, DateTime, ForeignKey, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.meta import server_now
from app.db.base import Base


def _uuid() -> str:
    return str(uuid.uuid4())


class WorkspaceState(Base):
    """单行表（id 固定为 1）：保存工作区全局 revision。"""

    __tablename__ = "workspace_state"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    revision: Mapped[int] = mapped_column(Integer, nullable=False, default=0)


class Goal(Base):
    """目标：draft 或 active。"""

    __tablename__ = "goals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False, default="")
    deadline: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="draft")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=server_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now, onupdate=server_now
    )

    tasks: Mapped[list["Task"]] = relationship(back_populates="goal", cascade="all, delete-orphan")
    proposals: Mapped[list["PlanProposal"]] = relationship(back_populates="goal")


class AvailabilityDay(Base):
    """工作区每日可用分钟：全局共享一份，不按目标复制。"""

    __tablename__ = "availability_days"
    __table_args__ = (UniqueConstraint("day_date", name="uq_availability_day_date"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    day_date: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    available_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=server_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now, onupdate=server_now
    )


class Task(Base):
    """任务：执行状态与排期分开，剩余量与实际投入不混用。"""

    __tablename__ = "tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    goal_id: Mapped[str] = mapped_column(String(36), ForeignKey("goals.id"), nullable=False, index=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    estimated_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    remaining_minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    execution_status: Mapped[str] = mapped_column(String(16), nullable=False, default="todo")
    scheduled_date: Mapped[date | None] = mapped_column(Date, nullable=True)
    required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=server_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now, onupdate=server_now
    )

    goal: Mapped["Goal"] = relationship(back_populates="tasks")


class PlanProposal(Base):
    """草案：初始或调整。完整对外 PlanProposal 以 JSON 快照保存在 payload。"""

    __tablename__ = "plan_proposals"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    goal_id: Mapped[str] = mapped_column(String(36), ForeignKey("goals.id"), nullable=False, index=True)
    kind: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="pending")
    base_revision: Mapped[int] = mapped_column(Integer, nullable=False)
    outcome: Mapped[str] = mapped_column(String(32), nullable=False, default="feasible")
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=server_now)
    applied_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    goal: Mapped["Goal"] = relationship(back_populates="proposals")


class ChangeRecord(Base):
    """已提交业务变化的最小历史记录。"""

    __tablename__ = "change_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    goal_id: Mapped[str | None] = mapped_column(String(36), ForeignKey("goals.id"), nullable=True, index=True)
    kind: Mapped[str] = mapped_column(String(32), nullable=False)
    summary: Mapped[str] = mapped_column(Text, nullable=False, default="")
    payload: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=server_now)


class IdempotencyRecord(Base):
    """幂等记录：只保存请求摘要与响应，不保存含密钥的原始请求体。"""

    __tablename__ = "idempotency_records"
    __table_args__ = (UniqueConstraint("scope", "idempotency_key", name="uq_idempotency_scope_key"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    scope: Mapped[str] = mapped_column(String(64), nullable=False)
    idempotency_key: Mapped[str] = mapped_column(String(64), nullable=False)
    request_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    status_code: Mapped[int] = mapped_column(Integer, nullable=False, default=200)
    response_payload: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=server_now)
