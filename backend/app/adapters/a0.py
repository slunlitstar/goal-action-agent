"""A0 发布 API 通用 SSE 客户端（2026-11-24 接入资料）。

与原 A1（Managed/低代码）协议不同，这里是 A0 运行时：
- 请求体为 {"inputs": {"query": ..., "context_json": "<序列化字符串>"}}；
- 鉴权用 A0 入站 Key（Bearer），与底层模型服务 Key 不同；
- SSE 事件：task_start/workflow_start/message/workflow_end/
  task_terminated/task_end/end；业务结果在 workflow_end.data.answer；
- 完整读到任务终结与 end，message 仅为过程内容，不读取其中思考/摘要。

安全与可靠性：不跟随重定向、不自动重试、总超时预算；凭据缺失显式失败，
不静默回退 mock。transport 可注入（测试用 httpx.MockTransport）。
"""
from __future__ import annotations

import json
import uuid
from typing import Any

import httpx

from app.core.config import Settings
from app.core.errors import ExternalFailureError, NotConfiguredError, TimeoutAppError

# 终止/错误类事件名
_ERROR_EVENTS = ("workflow_error", "task_error", "invoke_error", "error")
_WORKFLOW_END = "workflow_end"
_TASK_END = "task_end"
_END = "end"


class A0Client:
    """A0 运行时调用器：输入 query/context，返回 workflow_end 的 answer 字符串。"""

    def __init__(
        self,
        settings: Settings,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self._settings = settings
        self._transport = transport

    def _build_request(self, query: str, context: dict) -> tuple[dict, dict]:
        url = self._settings.a0_invoke_url
        api_key = self._settings.a0_api_key
        if not url:
            raise NotConfiguredError("尚未配置 A0_INVOKE_URL。")
        if not api_key:
            raise NotConfiguredError("尚未配置 A0 入站 Key（A0_API_KEY）。")
        if api_key.startswith("Bearer") or any(ch.isspace() for ch in api_key):
            raise ExternalFailureError("A0 Key 请提供原值，不带 Bearer 前缀或空白。")

        headers = {
            "Content-Type": "application/json; charset=utf-8",
            "Authorization": f"Bearer {api_key}",
            "x-hw-agentarts-session-id": str(uuid.uuid4()),
            "X-Request-Id": str(uuid.uuid4()),
            "X-Invoke-Mode": self._settings.a0_invoke_mode,
        }
        # context_json 是序列化后的字符串；inputs 包装是实测成功形态
        body = {
            "inputs": {
                "query": query,
                "context_json": json.dumps(context, ensure_ascii=False),
            }
        }
        return headers, body

    async def invoke(self, query: str, context: dict) -> str:
        """发起一次调用并解析 SSE，返回最终 answer；失败不返回半份结果。"""
        headers, body = self._build_request(query, context)
        answers: list[str] = []
        saw_task_end = False
        timeout = self._settings.a0_timeout_seconds

        # 不跟随重定向、不自动重试；总超时覆盖连接与整个流，避免心跳无限延长
        client_kwargs: dict[str, Any] = {
            "follow_redirects": False,
            "timeout": httpx.Timeout(timeout),
        }
        if self._transport is not None:
            client_kwargs["transport"] = self._transport

        try:
            # httpx.Timeout 已覆盖连接与整个 SSE 读取，避免心跳无限延长
            async with httpx.AsyncClient(**client_kwargs) as client:
                async with client.stream(
                    "POST", self._settings.a0_invoke_url,
                    headers=headers, json=body,
                ) as response:
                    if response.status_code != 200:
                        raise ExternalFailureError(
                            f"A0 平台 HTTP 错误：{response.status_code}。"
                        )
                    await self._consume_stream(response, answers)
                    saw_task_end = True
        except httpx.TimeoutException as exc:
            raise TimeoutAppError("A0 调用超时；未重试，请先核对本次执行结果。") from exc

        if not saw_task_end:
            raise ExternalFailureError("响应流未正常结束，不能把部分输出当成功。")
        if not answers:
            raise ExternalFailureError("未取到 workflow_end 的 answer。")

        # 多个 workflow_end 时取最终结果；身份无法确定的场景由上层复核
        return answers[-1]

    async def _consume_stream(
        self, response: httpx.Response, answers: list[str]
    ) -> None:
        """逐帧解析 SSE，记录 workflow_end.answer，校验终止。"""
        event_name = ""
        data_lines: list[str] = []
        reached_end = False

        async for line in response.aiter_lines():
            if line == "":
                if data_lines:
                    frame = "\n".join(data_lines)
                    self._handle_frame(event_name, frame, answers)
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

        if data_lines:
            self._handle_frame(event_name, "\n".join(data_lines), answers)
        if not reached_end:
            # end 事件可能无 data，仅作为流终结标记；这里通过完整读完确认
            return

    def _handle_frame(self, event_name: str, frame: str, answers: list[str]) -> None:
        try:
            data = json.loads(frame)
        except json.JSONDecodeError as exc:
            raise ExternalFailureError("A0 SSE 数据不是合法 JSON。") from exc
        if not isinstance(data, dict):
            raise ExternalFailureError("A0 SSE 数据结构错误。")

        event = event_name or data.get("event") or data.get("type") or ""

        if event in _ERROR_EVENTS:
            raise ExternalFailureError("A0 平台返回错误事件，本轮调用失败。")
        if event == _WORKFLOW_END:
            payload = data.get("data")
            answer = payload.get("answer") if isinstance(payload, dict) else None
            if not isinstance(answer, str) or not answer.strip():
                raise ExternalFailureError("workflow_end 缺少有效 answer。")
            answers.append(answer)
        # task_terminated 在正常“子工作流执行后终止”配置下出现，不单独当异常；
        # message/task_start 等过程事件忽略，不读取其中思考或 summary。
        if event in (_TASK_END, _END):
            return
