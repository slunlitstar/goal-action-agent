"""A4 复盘适配器：经 A0 运行时调用 experience_reviewer 并校验五字段。

A4 输出（reply/questions/review/experience_suggestion/
experience_references）由 A0 workflow_end.data.answer 承载，是 JSON 字符串。
本适配器负责调用与严格校验，不做字段语义转换之外的加工；模型不直接写库。

真实凭据未配置时显式失败（由 A0Client 抛 NOT_CONFIGURED），不静默回退 mock。
transport 可注入，测试用 httpx.MockTransport 隔离，无真实网络。
"""
from __future__ import annotations

import json
import re

import httpx
from pydantic import ValidationError

from app.adapters.a0 import A0Client
from app.adapters.a0 import strict_object
from app.core.config import Settings
from app.core.errors import ExternalFailureError
from app.schemas.experience import ReviewResponse

_FENCE_PATTERN = re.compile(
    r"^```(?:json)?\s*\n(?P<body>[\s\S]*?)\n```$", re.IGNORECASE
)


class ReviewAdapter:
    """A4 复盘调用器：返回校验后的 ReviewResponse dict。"""

    provider_name = "agentarts"
    simulated = False

    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._client = A0Client(settings, transport=transport)

    async def run_review(self, query: str, context: dict) -> dict:
        answer = await self._client.invoke(query, context, {"experience_reviewer_v1"})
        return self._parse_answer(answer)

    @staticmethod
    def _parse_answer(answer: str) -> dict:
        raw = answer.strip()
        fenced = _FENCE_PATTERN.match(raw)
        if fenced:
            raw = fenced.group("body")
        try:
            obj = strict_object(raw)
            if set(obj) != {"reply","questions","review","experience_suggestion","experience_references"}:
                raise ValueError()
        except ValueError as exc:
            raise ExternalFailureError("A4 回复无法解析为单个 JSON 对象。") from exc
        try:
            return ReviewResponse.model_validate(obj).model_dump()
        except ValidationError as exc:
            raise ExternalFailureError("A4 复盘结构不合法。") from exc
