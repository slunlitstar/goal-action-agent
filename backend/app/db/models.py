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
    # blocked/unknown 时剩余量未知，允许为空
    remaining_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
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


# ==================== 第二轮新增模型 ====================


class FeedbackRecord(Base):
    """任务反馈记录：完成/部分/受阻/未知，remaining 与 spent 分开，不互相推算。"""

    __tablename__ = "feedback_records"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    task_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("tasks.id"), nullable=False, index=True
    )
    goal_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("goals.id"), nullable=False, index=True
    )
    execution_status: Mapped[str] = mapped_column(String(16), nullable=False)
    # 未反馈/未知时可为空；done 归零；partial 必须 >0
    remaining_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    spent_minutes: Mapped[int | None] = mapped_column(Integer, nullable=True)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    is_correction: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now
    )


class Message(Base):
    """目标会话消息：user/assistant；extra 保存待确认卡片等结构化附加信息。"""

    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    goal_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("goals.id"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # 结构化附加：clarification / feedback_suggestion / availability_suggestion / proposal_id
    extra: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now
    )


class ModelConfig(Base):
    """自定义兼容文本模型配置；api_key 仅以 Fernet 加密存储，绝不保存明文。"""

    __tablename__ = "model_configs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(100), nullable=False)
    base_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    model: Mapped[str] = mapped_column(String(200), nullable=False)
    encrypted_api_key: Mapped[str | None] = mapped_column(Text, nullable=True)
    # 仅保存末尾短标识/是否已保存，不含真实 Key
    key_hint: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    last_test_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="never"
    )
    last_tested_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    last_test_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=server_now,
        onupdate=server_now,
    )


class AppSettings(Base):
    """单行（id 固定 1）工作区设置：模型来源、自定义配置、聊天留存偏好。"""

    __tablename__ = "app_settings"

    id: Mapped[int] = mapped_column(
        Integer, primary_key=True, autoincrement=False
    )
    model_source: Mapped[str] = mapped_column(
        String(16), nullable=False, default="agentarts"
    )
    custom_config_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("model_configs.id"), nullable=True
    )
    store_conversation_history: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=server_now,
        onupdate=server_now,
    )


# ==================== 复盘经验模型 ====================


class Experience(Base):
    """复盘经验：确认保存后持久化，独立于聊天。

    定稿状态语义（见 经验契约增补提案审阅 2.1）：
    - lifecycle_status 管理确认/停用：confirmed / inactive；
    - evidence_status 独立描述证据程度：pending_observation /
      user_reported_observation，与确认/启用分离；
    - enabled 需用户明确授权，观察回填不会自动启用；
    - outcome=effective 仅代表用户评价，不代表因果已证明。

    复杂嵌套（facts/cause_hypotheses/trial/observations/source_refs）
    以 JSON 保留 A4 完整逐项结构，避免静默只取第一项。
    """

    __tablename__ = "experiences"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    # 来源关联，均可空；目标/任务/反馈移除时解除绑定（SET NULL）
    goal_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("goals.id", ondelete="SET NULL"),
        nullable=True, index=True,
    )
    task_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("tasks.id", ondelete="SET NULL"),
        nullable=True, index=True,
    )
    feedback_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("feedback_records.id", ondelete="SET NULL"),
        nullable=True,
    )

    title: Mapped[str] = mapped_column(String(120), nullable=False)
    situation: Mapped[str] = mapped_column(Text, nullable=False, default="")
    # 对齐 A4 applicable_when
    applicability: Mapped[str] = mapped_column(Text, nullable=False)
    # 方法总结与限制（不能用 attempt 替代 lesson）
    lesson: Mapped[str] = mapped_column(Text, nullable=False, default="")
    limitations: Mapped[str] = mapped_column(Text, nullable=False, default="")

    lifecycle_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="confirmed"
    )
    evidence_status: Mapped[str] = mapped_column(
        String(32), nullable=False, default="pending_observation"
    )
    outcome: Mapped[str] = mapped_column(
        String(16), nullable=False, default="unknown"
    )
    # 原因假设核实状态；模型不能设置 verified，仅服务端依据来源处理
    hypothesis_status: Mapped[str] = mapped_column(
        String(16), nullable=False, default="unverified"
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False
    )
    reference_count: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0
    )

    # 嵌套逐项结构（A4 五字段中的 review 内容）
    facts: Mapped[list] = mapped_column(JSON, nullable=False, default=list)
    cause_hypotheses: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list
    )
    trial: Mapped[dict | None] = mapped_column(JSON, nullable=True)
    observations: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list
    )
    source_refs: Mapped[list] = mapped_column(
        JSON, nullable=False, default=list
    )

    observed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=server_now
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        default=server_now,
        onupdate=server_now,
    )
