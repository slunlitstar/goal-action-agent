"""自定义兼容文本模型适配器（Chat Completions，非流式）。

- 仅在已校验的 Base URL 后拼一次 /chat/completions，Bearer 解密 Key；
- 连接固定到 url_guard 解析出的已校验 IP，Host/SNI 保留原域名，防 DNS 重绑定；
- 不跟随重定向；最多一次结构修复（去代码围栏），失败即报错，不静默换服务；
- 输出与 AgentArts 相同的 InternalPlanCandidate，再经 Pydantic 与业务校验。
"""
from __future__ import annotations

import json
import re
import time

import httpx
from pydantic import ValidationError

from app.adapters.base import InternalPlanCandidate, PlannerAdapter
from app.core.errors import ExternalFailureError, TimeoutAppError

_FENCE_PATTERN = re.compile(
    r"^```(?:json)?\s*\n(?P<body>[\s\S]*?)\n```$", re.IGNORECASE
)
_TIMEOUT_SECONDS = 20


class CheckedHTTPSTransport(httpx.AsyncHTTPTransport):
    """把连接目标固定到已校验 IP，保留原域名 Host/SNI 的传输层。

    这样 HTTP 库不会重新做一次未校验的 DNS 解析，消除 DNS 重绑定窗口。
    """

    def __init__(self, host: str, verified_ips: list[str], **kwargs):
        self._host = host
        self._ip = verified_ips[0]
        super().__init__(**kwargs)

    async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
        # 用已校验 IP 替换 URL 主机；保留 Host 头与 TLS SNI 为原域名
        request.extensions["sni"] = self._host.encode("utf-8")
        request.headers["Host"] = self._host
        request.url = httpx.URL(
            str(request.url).replace(
                f"https://{self._host}", f"https://{self._ip}", 1
            )
        )
        return await super().handle_async_request(request)


class CustomChatAdapter(PlannerAdapter):
    """调用用户自定义 Chat Completions 服务。"""

    provider_name = "custom"
    simulated = False

    def __init__(
        self,
        base_url: str,
        model: str,
        api_key: str,
        verified_ips: list[str],
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model
        self._api_key = api_key
        self._endpoint = f"{self._base_url}/chat/completions"
        if transport is None:
            # 从完整 base_url 取主机名
            host = httpx.URL(self._base_url).host or ""
            transport = CheckedHTTPSTransport(host, verified_ips)
        self._client = httpx.AsyncClient(
            transport=transport,
            timeout=_TIMEOUT_SECONDS,
            follow_redirects=False,
        )

    async def aclose(self) -> None:
        await self._client.aclose()

    async def chat_completion_text(self, prompt: str) -> tuple[str, int]:
        """发送非流式请求，返回 (文本内容, 耗时毫秒)。"""
        body = {
            "model": self._model,
            "messages": [{"role": "user", "content": prompt}],
            "stream": False,
            "temperature": 0.2,
        }
        headers = {
            "Authorization": f"Bearer {self._api_key}",
            "Content-Type": "application/json",
        }
        started = time.perf_counter()
        try:
            response = await self._client.post(
                self._endpoint, json=body, headers=headers
            )
        except httpx.TimeoutException as exc:
            raise TimeoutAppError("自定义模型连接超时。") from exc
        except httpx.HTTPError as exc:
            raise ExternalFailureError(
                "自定义模型请求失败。"
            ) from exc
        latency_ms = int((time.perf_counter() - started) * 1000)

        if response.status_code != 200:
            # 重定向/鉴权/服务错误均明确失败，不回显 Key
            raise ExternalFailureError(
                f"自定义模型返回 HTTP {response.status_code}。"
            )
        try:
            data = response.json()
            content = data["choices"][0]["message"]["content"]
        except (json.JSONDecodeError, KeyError, IndexError, TypeError) as exc:
            raise ExternalFailureError(
                "自定义模型响应结构不符合 Chat Completions。"
            ) from exc
        if not isinstance(content, str) or not content.strip():
            raise ExternalFailureError("自定义模型返回内容为空。")
        return content, latency_ms

    @staticmethod
    def _parse_candidate(text: str) -> InternalPlanCandidate:
        """文本 → InternalPlanCandidate，含一次去围栏结构修复。"""
        raw = text.strip()
        candidate_obj = None
        try:
            candidate_obj = json.loads(raw)
        except json.JSONDecodeError:
            fenced = _FENCE_PATTERN.match(raw)
            if fenced:
                try:
                    candidate_obj = json.loads(fenced.group("body"))
                except json.JSONDecodeError:
                    candidate_obj = None
        if candidate_obj is None:
            raise ExternalFailureError(
                "自定义模型回复无法解析为单个 JSON 对象。"
            )
        try:
            return InternalPlanCandidate.model_validate(candidate_obj)
        except ValidationError as exc:
            raise ExternalFailureError("自定义模型候选结构不合法。") from exc

    async def generate_initial_plan(
        self, context: dict
    ) -> InternalPlanCandidate:
        # 把后端 context 作为提示输入；模型不直接接触数据库
        prompt = json.dumps(
            {
                "instruction": "请基于以下 context 输出符合内部计划 JSON 结构的候选。",
                "schema": InternalPlanCandidate.model_json_schema(),
                "context": context,
            },
            ensure_ascii=False,
        )
        text, _ = await self.chat_completion_text(prompt)
        return self._parse_candidate(text)

    async def generate_adjustment_plan(self, context: dict) -> InternalPlanCandidate:
        prompt=json.dumps({"instruction":"仅改变全部未完成任务的日期，保留真实 task_id；未知量需澄清。输出指定 JSON Schema。",
            "schema":InternalPlanCandidate.model_json_schema(),"context":context},ensure_ascii=False)
        text,_=await self.chat_completion_text(prompt)
        return self._parse_candidate(text)
