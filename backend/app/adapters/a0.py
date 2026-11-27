"""Published A0 SSE protocol: one request, terminal events, no retries."""
from __future__ import annotations

import asyncio
import json
import uuid
from urllib.parse import urlsplit

import httpx

from app.core.config import Settings
from app.core.errors import ExternalFailureError, NotConfiguredError, TimeoutAppError


def strict_object(raw: str) -> dict:
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate JSON key")
            result[key] = value
        return result
    try:
        value = json.loads(raw, object_pairs_hook=pairs,
                           parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
        if not isinstance(value, dict):
            raise ValueError()
        return value
    except (ValueError, TypeError):
        raise ExternalFailureError("模型响应不是合法的单个 JSON 对象。") from None


class A0Client:
    def __init__(self, settings: Settings, transport=None):
        self.settings = settings
        self.transport = transport

    async def invoke(self, query: str, context: dict, expected: set[str] | None = None) -> str:
        cfg = self.settings
        if not cfg.a0_invoke_url or not cfg.a0_api_key:
            raise NotConfiguredError("请配置服务端 A0_CONFIG_FILE 或 A0_INVOKE_URL/A0_API_KEY。")
        url = urlsplit(cfg.a0_invoke_url)
        if (url.scheme != "https" or not (url.hostname or "").endswith(".huaweicloud-agentarts.com")
                or url.username or url.password or url.port not in (None, 443)
                or not url.path.endswith("/invocations") or url.query or url.fragment):
            raise NotConfiguredError("A0 调用地址必须是 AgentArts HTTPS 运行时入口。")
        if cfg.a0_api_key.startswith("Bearer") or any(c.isspace() for c in cfg.a0_api_key):
            raise NotConfiguredError("A0 Key 仅填写原值，不带 Bearer 前缀或空白。")
        headers = {"Content-Type": "application/json", "Authorization": f"Bearer {cfg.a0_api_key}",
                   "x-hw-agentarts-session-id": str(uuid.uuid4()), "X-Request-Id": str(uuid.uuid4()),
                   "X-Invoke-Mode": cfg.a0_invoke_mode}
        body = {"inputs": {"query": query, "context_json": json.dumps(context, ensure_ascii=False)}}
        try:
            async with asyncio.timeout(cfg.a0_timeout_seconds):
                async with httpx.AsyncClient(transport=self.transport, follow_redirects=False,
                                             timeout=cfg.a0_timeout_seconds) as client:
                    async with client.stream("POST", cfg.a0_invoke_url, headers=headers, json=body) as response:
                        if response.status_code != 200:
                            raise ExternalFailureError(f"A0 平台 HTTP 错误：{response.status_code}。")
                        if "text/event-stream" not in response.headers.get("content-type", ""):
                            raise ExternalFailureError("A0 返回了非 SSE 响应。")
                        return await self._consume(response, expected)
        except (TimeoutError, httpx.TimeoutException):
            raise TimeoutAppError("A0 调用超时；未重试，请核对本次结果。") from None
        except httpx.HTTPError:
            raise ExternalFailureError("A0 网络连接中断；未重试，未保存候选。") from None

    async def _consume(self, response, expected):
        event, lines, size = "", [], 0
        task_id, seen_task_end, seen_end = None, False, False
        answers = []

        def frame():
            nonlocal task_id, seen_task_end, seen_end
            data = strict_object("\n".join(lines)) if lines else {}
            kind = event or data.get("event") or data.get("type")
            payload = data.get("data") or {}
            if not isinstance(payload, dict):
                payload = {}
            if kind in {"error", "workflow_error", "task_error", "invoke_error", "exception"}:
                raise ExternalFailureError("A0 返回错误事件，本轮失败。")
            current_id = data.get("task_id") or payload.get("task_id") or payload.get("executionId") or payload.get("execution_id")
            if current_id and task_id and current_id != task_id:
                raise ExternalFailureError("A0 响应任务身份不一致。")
            task_id = task_id or current_id
            if kind == "workflow_end":
                name = payload.get("workflow_name") or data.get("workflow_name")
                if expected and name not in expected:
                    return
                answer = payload.get("answer")
                if not isinstance(answer, str) or not answer.strip():
                    raise ExternalFailureError("A0 最终业务结果为空。")
                answers.append(answer)
            elif kind == "task_end":
                seen_task_end = True
            elif kind == "end":
                seen_end = True

        async for line in response.aiter_lines():
            size += len(line.encode("utf-8")) + 1
            if size > self.settings.a0_max_response_bytes:
                raise ExternalFailureError("A0 响应超过大小限制。")
            if not line:
                if lines or event:
                    frame()
                event, lines = "", []
            elif not line.startswith(":"):
                field, _, value = line.partition(":")
                if field == "event":
                    event = value.lstrip(" ")
                elif field == "data":
                    lines.append(value[1:] if value.startswith(" ") else value)
        if lines or event:
            frame()
        if not seen_task_end or not seen_end or len(answers) != 1:
            raise ExternalFailureError("A0 流未完整结束或业务工作流身份不明确，未保存候选。")
        return answers[0]
