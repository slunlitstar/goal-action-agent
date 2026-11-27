"""AgentArts 真实适配器（默认规划路径）。

严格按 agentarts/initial-planner/B后端交接.md 与 Node 诊断脚本实现：
- POST InvokeChat，Bearer 入站密钥 + 独立会话头；
- query 内放序列化的 {"context": ...}；
- SSE 累积 chat.delta，以 chat.final 为准，忽略 reasoning；
- 60 秒总超时预算，不自动重试、不静默切换供应商。

未实际连通前不得标记为已完成；错误不回显鉴权头或私密提示词。
"""
from __future__ import annotations

import json
import re
import uuid

import anyio
import httpx
from pydantic import ValidationError

from app.adapters.base import InternalPlanCandidate, PlannerAdapter
from app.core.config import Settings
from app.core.errors import ExternalFailureError

# 允许的华为云主机后缀
_ALLOWED_HOST_SUFFIXES = (".huaweicloud-agentarts.com", ".myhuaweicloud.com")
_AGENT_NAME_PATTERN = re.compile(r"^[a-z][a-z0-9-]{0,38}[a-z0-9]$")
_FENCE_PATTERN = re.compile(r"^```(?:json)?\s*\n(?P<body>[\s\S]*?)\n```$", re.IGNORECASE)


class AgentArtsAdapter(PlannerAdapter):
    """通过 HTTPX 调用 Managed Agent 运行时。"""

    provider_name = "agentarts"
    simulated = False

    def __init__(self, settings: Settings) -> None:
        self._settings = settings

    def _build_request(self) -> tuple[str, dict[str, str], dict]:
        """校验配置并构建 URL、请求头与请求体。"""
        endpoint = self._settings.agentarts_endpoint
        agent_name = self._settings.agentarts_agent_name
        api_key = self._settings.agentarts_api_key

        # 校验 origin：必须 HTTPS、无路径/端口/凭据/查询
        try:
            origin = httpx.URL(endpoint)
        except httpx.InvalidURL as exc:
            raise ExternalFailureError("AgentArts 访问域名配置无效。") from exc
        host = origin.host or ""
        if (
            origin.scheme != "https"
            or origin.username
            or origin.password
            or origin.query
            or origin.fragment
            or origin.port
            or origin.path not in ("", "/")
            or not any(host.endswith(suffix) for suffix in _ALLOWED_HOST_SUFFIXES)
        ):
            raise ExternalFailureError(
                "AgentArts Endpoint 须为控制台提供的 HTTPS 域名，不含路径或端口。"
            )

        if not _AGENT_NAME_PATTERN.match(agent_name):
            raise ExternalFailureError("Agent 名称格式错误。")
        if not api_key or any(ch.isspace() for ch in api_key) or api_key.startswith("Bearer"):
            raise ExternalFailureError("请配置入站 API Key 原值，不带 Bearer 前缀。")

        url = (
            f"{origin.scheme}://{host}"
            f"/runtimes/managed-{agent_name}/invocations/v1/chat/completions"
        )
        session_id = str(uuid.uuid4())
        headers = {
            "Content-Type": "application/json",
            "Accept": "text/event-stream",
            "Authorization": f"Bearer {api_key}",
            "X-Hw-Agentarts-Session-Id": session_id,
        }
        return url, headers, {"session_id": session_id}

    async def generate_initial_plan(self, context: dict) -> InternalPlanCandidate:
        url, headers, meta = self._build_request()
        # 整个 {"context": ...} 序列化后放在 query 字符串
        body = {"query": json.dumps({"context": context}, ensure_ascii=False)}

        collected_text = ""
        final_received = False
        timeout = self._settings.agentarts_timeout_seconds

        # 总超时预算：覆盖连接、读取整个 SSE 流，避免心跳无限延长
        async with anyio.fail_after(timeout):
            async with httpx.AsyncClient() as client:
                async with client.stream("POST", url, headers=headers, json=body) as response:
                    if response.status_code != 200:
                        raise ExternalFailureError(
                            f"平台 HTTP 错误：{response.status_code}。"
                        )
                    if "text/event-stream" not in response.headers.get("content-type", "").lower():
                        raise ExternalFailureError("平台未返回 SSE，请核对访问域名与路径。")

                    event_name = ""
                    data_lines: list[str] = []
                    async for line in response.aiter_lines():
                        if line == "":
                            # 空行：一帧结束
                            if data_lines:
                                frame = "\n".join(data_lines)
                                collected_text, final_received = self._handle_frame(
                                    event_name, frame, collected_text
                                )
                                event_name = ""
                                data_lines = []
                            continue
                        if line.startswith(":"):
                            continue  # 注释/心跳
                        if ":" in line:
                            field, _, value = line.partition(":")
                            if value.startswith(" "):
                                value = value[1:]
                        else:
                            field, value = line, ""
                        if field == "event":
                            event_name = value
                        elif field == "data":
                            data_lines.append(value)

        if not final_received:
            raise ExternalFailureError("响应流结束但未收到 chat.final，不能把部分输出当成功。")
        return self._parse_candidate(collected_text)

    @staticmethod
    def _handle_frame(event_name: str, frame: str, text: str) -> tuple[str, bool]:
        """处理单个 SSE 帧，返回（累计文本，是否收到有效 final）。"""
        try:
            data = json.loads(frame)
        except json.JSONDecodeError as exc:
            raise ExternalFailureError("平台 SSE 数据不是合法 JSON。") from exc
        if not isinstance(data, dict):
            raise ExternalFailureError("平台 SSE 数据结构错误。")

        event = event_name or data.get("event_type", "")

        if event == "chat.error":
            raise ExternalFailureError("平台返回 chat.error，本轮生成失败。")
        if event in ("chat.interrupt_result", "chat.ask_user_question", "chat.invocation_paused"):
            raise ExternalFailureError("平台中断或等待交互，当前路径不支持多轮交互。")
        if event in ("chat.tool_call", "chat.tool_update", "chat.tool_result"):
            raise ExternalFailureError("平台触发工具事件，客户端不自动批准任何操作。")
        if event == "chat.delta":
            content = data.get("content")
            if not isinstance(content, str):
                raise ExternalFailureError("chat.delta 缺少文本 content。")
            text += content
        if event == "chat.final":
            if data.get("is_complete") is False:
                raise ExternalFailureError("chat.final 标记未完成。")
            final_content = data.get("content")
            # final.content 非空时为完整响应；为空则保留已累积 delta
            if isinstance(final_content, str) and final_content.strip():
                text = final_content
            if not text.strip():
                raise ExternalFailureError("最终候选文本为空。")
            return text, True
        # chat.reasoning、usage、keepalive 等均忽略，不拼进候选
        return text, False

    @staticmethod
    def _parse_candidate(text: str) -> InternalPlanCandidate:
        raw = text.strip()
        fenced = _FENCE_PATTERN.match(raw)
        if fenced:
            raw = fenced.group("body")
        try:
            obj = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ExternalFailureError("模型回复无法解析为单个 JSON 对象。") from exc
        try:
            return InternalPlanCandidate.model_validate(obj)
        except ValidationError as exc:
            raise ExternalFailureError("模型候选结构不合法。") from exc
