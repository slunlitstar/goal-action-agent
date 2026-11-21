"""工作区设置相关模型，对齐 openapi 的 Settings / SettingsPatch。"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ModelSource = Literal["agentarts", "custom"]


class Settings(BaseModel):
    """对外设置对象；含默认规划器的就绪与模拟状态。"""

    model_config = ConfigDict(extra="forbid")

    model_source: ModelSource
    custom_config_id: str | None = Field(default=None)
    store_conversation_history: bool
    default_provider_ready: bool
    default_provider_simulated: bool
    timezone: Literal["Asia/Shanghai"] = "Asia/Shanghai"
    workspace_mode: Literal["single_demo_workspace"] = "single_demo_workspace"


class SettingsPatch(BaseModel):
    """设置更新；至少一个字段。切换到 custom 需确认外部处理。

    纯偏好/模型来源选择不直接改变业务事实，按规则不提升 revision。
    """

    model_config = ConfigDict(extra="forbid")

    model_source: ModelSource | None = None
    custom_config_id: str | None = None
    store_conversation_history: bool | None = None
    confirm_external_processing: bool | None = None
