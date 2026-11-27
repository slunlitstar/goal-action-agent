"""自定义模型配置相关模型，对齐 openapi 的 ModelConfig/Input/Patch/TestResult。"""
from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

TestStatus = Literal["never", "passed", "failed"]


class ModelConfig(BaseModel):
    """对外脱敏配置：绝不回传明文 Key。"""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str = Field(max_length=100)
    base_url: str
    model: str = Field(max_length=200)
    has_api_key: bool
    key_hint: str
    last_test_status: TestStatus
    last_tested_at: datetime | None
    last_test_error: str | None
    created_at: datetime
    updated_at: datetime


class ModelConfigInput(BaseModel):
    """新增配置；api_key 仅写入。"""

    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=100)
    base_url: str = Field(max_length=2048)
    model: str = Field(min_length=1, max_length=200)
    api_key: str = Field(min_length=1, max_length=8192)


class ModelConfigPatch(BaseModel):
    """修改配置；省略 api_key 保留原值，空字符串无效。"""

    model_config = ConfigDict(extra="forbid")

    name: str | None = Field(default=None, min_length=1, max_length=100)
    base_url: str | None = Field(default=None, max_length=2048)
    model: str | None = Field(default=None, min_length=1, max_length=200)
    api_key: str | None = Field(default=None, max_length=8192)


class TestResult(BaseModel):
    """连接测试结果。"""

    model_config = ConfigDict(extra="forbid")

    config_id: str
    status: Literal["passed", "failed"]
    message: str
    latency_ms: int = Field(ge=0)
    tested_at: datetime
