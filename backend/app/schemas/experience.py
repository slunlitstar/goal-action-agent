"""复盘经验相关 Pydantic 模型（任务 #9 定稿）。

对齐 A4 experience-reviewer 的五字段输出（reply/questions/review/
experience_suggestion/experience_references），并定义后端持久化对象、
确认保存/更正/观察回填/复盘请求的输入契约。

定稿要点（见 经验契约增补提案审阅）：
- confirm_save 为 const=true 且 required，由服务端校验；
- 确认保存、证据程度、启用资格三者分离；
- 观察回填允许 outcome=unknown，且不自动启用；
- 服务端字段（id/reference_count/created_at）不进入可写输入。
"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

# ---- 枚举别名 ----
LifecycleStatus = Literal["confirmed", "inactive"]
EvidenceStatus = Literal["pending_observation", "user_reported_observation"]
Outcome = Literal["unknown", "effective", "ineffective", "neutral"]
HypothesisStatus = Literal["unverified", "verified", "rejected"]
HypothesisOrigin = Literal["user_reported", "model_suggested"]
TrialDecision = Literal["suggested", "user_decided"]


# ==================== A4 嵌套子结构 ====================

class SourceStatement(BaseModel):
    """带逐项来源的陈述（facts/observations 通用）。"""

    model_config = ConfigDict(extra="forbid")

    statement: str = Field(min_length=1, max_length=1000)
    source_refs: list[str] = Field(min_length=1, max_length=10)


class CauseHypothesis(BaseModel):
    """原因假设：默认未核实，origin 区分用户报告与模型建议。"""

    model_config = ConfigDict(extra="forbid")

    statement: str = Field(min_length=1, max_length=1000)
    origin: HypothesisOrigin
    source_refs: list[str] = Field(min_length=1, max_length=10)


class Trial(BaseModel):
    """改进尝试：suggested 不能冒充用户确认（user_decided）。"""

    model_config = ConfigDict(extra="forbid")

    action: str = Field(min_length=1, max_length=1000)
    decision: TrialDecision
    source_refs: list[str] = Field(min_length=1, max_length=10)


class Review(BaseModel):
    """A4 review 块：事实/原因/尝试/观察，分别表示。"""

    model_config = ConfigDict(extra="forbid")

    facts: list[SourceStatement] = Field(default_factory=list, max_length=10)
    cause_hypotheses: list[CauseHypothesis] = Field(default_factory=list, max_length=10)
    trial: Trial | None = None
    observations: list[SourceStatement] = Field(default_factory=list, max_length=10)


class ExperienceSuggestion(BaseModel):
    """A4 待确认经验候选；不直接落库，需用户确认。"""

    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=1000)
    applicable_when: str = Field(min_length=1, max_length=1000)
    lesson: str = Field(min_length=1, max_length=1000)
    limitations: str = Field(min_length=1, max_length=1000)
    evidence_status: EvidenceStatus
    source_refs: list[str] = Field(min_length=1, max_length=10)


class ExperienceReference(BaseModel):
    """已有经验的引用：ID + 适用理由，经服务端过滤复核。"""

    model_config = ConfigDict(extra="forbid")

    experience_id: str = Field(min_length=1, max_length=36)
    application_reason: str = Field(min_length=1, max_length=1000)


# ==================== 对外持久化对象 ====================

class Experience(BaseModel):
    """持久化后的经验（对外 Experience）。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    goal_id: str | None
    task_id: str | None
    feedback_id: str | None
    title: str
    situation: str
    applicability: str
    lesson: str
    limitations: str
    lifecycle_status: LifecycleStatus
    evidence_status: EvidenceStatus
    outcome: Outcome
    hypothesis_status: HypothesisStatus
    enabled: bool
    reference_count: int
    facts: list[SourceStatement]
    cause_hypotheses: list[CauseHypothesis]
    trial: Trial | None
    observations: list[SourceStatement]
    source_refs: list[str]
    observed_at: datetime | None
    created_at: datetime
    updated_at: datetime


# ==================== 输入契约 ====================

class ExperienceInput(BaseModel):
    """确认保存经验（POST /experiences）。

    保存即 lifecycle_status=confirmed；未尝试时 evidence_status=
    pending_observation、enabled=false。不允许通过本输入直接启用或
    把原因假设标记为 verified。
    """

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    # const 校验：必须显式确认才能保存
    confirm_save: Literal[True]

    title: str = Field(min_length=1, max_length=120)
    situation: str = Field(default="", max_length=2000)
    applicability: str = Field(min_length=1, max_length=2000)
    lesson: str = Field(default="", max_length=2000)
    limitations: str = Field(default="", max_length=2000)

    goal_id: str | None = Field(default=None, max_length=36)
    task_id: str | None = Field(default=None, max_length=36)
    feedback_id: str | None = Field(default=None, max_length=36)

    facts: list[SourceStatement] = Field(default_factory=list, max_length=10)
    cause_hypotheses: list[CauseHypothesis] = Field(default_factory=list, max_length=10)
    trial: Trial | None = None
    observations: list[SourceStatement] = Field(default_factory=list, max_length=10)
    source_refs: list[str] = Field(default_factory=list, max_length=10)

    evidence_status: EvidenceStatus = "pending_observation"
    outcome: Outcome = "unknown"


class ExperiencePatch(BaseModel):
    """更正/停用/启用（PATCH /experiences/{id}）。

    全字段可选；不包含 id/reference_count/created_at 等服务端字段。
    enabled 可写，代表用户明确授权启用或停用。
    """

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)

    title: str | None = Field(default=None, min_length=1, max_length=120)
    situation: str | None = Field(default=None, max_length=2000)
    applicability: str | None = Field(default=None, min_length=1, max_length=2000)
    lesson: str | None = Field(default=None, max_length=2000)
    limitations: str | None = Field(default=None, max_length=2000)

    facts: list[SourceStatement] | None = Field(default=None, max_length=10)
    cause_hypotheses: list[CauseHypothesis] | None = Field(default=None, max_length=10)
    trial: Trial | None = None
    observations: list[SourceStatement] | None = Field(default=None, max_length=10)
    source_refs: list[str] | None = Field(default=None, max_length=10)

    lifecycle_status: LifecycleStatus | None = None
    evidence_status: EvidenceStatus | None = None
    outcome: Outcome | None = None
    hypothesis_status: HypothesisStatus | None = None
    enabled: bool | None = None


class ObservationInput(BaseModel):
    """观察回填（POST /experiences/{id}/observations）。

    允许 outcome=unknown（看不出效果）；回填后 evidence_status=
    user_reported_observation，但不自动 enabled，保持用户停用/不启用选择。
    """

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    observation: str = Field(min_length=1, max_length=1000)
    source_refs: list[str] = Field(default_factory=list, max_length=10)
    outcome: Outcome = "unknown"


class ReviewInput(BaseModel):
    """复盘请求（POST /goals/{goal_id}/reviews）。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    text: str = Field(min_length=1, max_length=16000)
    task_id: str | None = Field(default=None, max_length=36)


# ==================== 复盘响应 ====================

class ReviewResponse(BaseModel):
    """A4 复盘五字段承接（即时响应，不自动持久化）。"""

    model_config = ConfigDict(extra="forbid")

    reply: str = Field(min_length=1, max_length=2000)
    questions: list[str] = Field(default_factory=list, max_length=10)
    review: Review
    experience_suggestion: ExperienceSuggestion | None = None
    experience_references: list[ExperienceReference] = Field(default_factory=list, max_length=10)
