"""适配器抽象基类与内部候选数据结构。

内部结构对齐 agentarts/initial-planner/planner-output.schema.json，
仅用于服务端，不直接对外暴露；对外仍转换为 OpenAPI 的 PlanProposal。
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class InternalPlannerTask(BaseModel):
    """模型返回的单个任务（内部格式）。

    调整链路必须携带真实任务编号 task_id，后端按编号匹配而非标题；
    初始规划为新建任务，task_id 留空（由后端生成正式 ID）。
    """

    model_config = ConfigDict(extra="forbid")

    task_id: str | None = Field(default=None, max_length=36)
    title: str = Field(min_length=1, max_length=200)
    estimated_minutes: int = Field(ge=1, le=1440)
    scheduled_date: date
    required: bool
    notes: str = Field(default="", max_length=2000)


class InternalPlanCandidate(BaseModel):
    """模型生成的完整候选（内部格式）。"""

    model_config = ConfigDict(extra="forbid")

    outcome: Literal["feasible", "infeasible", "needs_clarification"]
    summary: str = Field(min_length=1, max_length=2000)
    reasons: list[Annotated[str, Field(min_length=1, max_length=1000)]]
    # Prefix added when mapping to public reasons; preserve the 1000-char limit.
    questions: list[Annotated[str, Field(min_length=1, max_length=996)]]
    tasks: list[InternalPlannerTask]
    # 目标总剩余需求（含未排上的部分）；为 0 时退回按 tasks 求和
    total_required_minutes: int = Field(default=0, ge=0)


class PlannerAdapter(ABC):
    """规划适配器统一接口。"""

    @property
    @abstractmethod
    def provider_name(self) -> str:
        """对外 provider 标识：mock | agentarts | custom。"""

    @property
    @abstractmethod
    def simulated(self) -> bool:
        """是否为模拟实现。"""

    @abstractmethod
    async def generate_initial_plan(self, context: dict) -> InternalPlanCandidate:
        """根据后端构建的 context 生成初始计划候选。

        外部调用在数据库事务之外进行；实现需遵守总超时，不静默切换供应商。
        """

    async def generate_adjustment_plan(
        self, context: dict
    ) -> InternalPlanCandidate:
        """根据最新 context 生成未完成任务的调整候选。

        真实/低代码适配器待接入时覆盖；默认未实现，由服务层转成明确错误，
        不静默回退到 mock。
        """
        raise NotImplementedError("该适配器尚未实现调整链路。")
