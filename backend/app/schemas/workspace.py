"""工作区数据清除输入，对齐 openapi 的 ClearInput。"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

ClearScope = Literal["conversations", "all"]


class ClearInput(BaseModel):
    """清除请求：必须显式确认文本与当前版本。"""

    model_config = ConfigDict(extra="forbid")

    base_revision: int = Field(ge=0)
    confirm_text: Literal["清除"]
