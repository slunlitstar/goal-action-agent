"""Independent AgentArts low-code workflow client; stdlib only.

Protocol verified against the independently deployed workflow API (2026-11-18).
Never imports Managed Agents code or reads its configuration/environment.
"""
from __future__ import annotations

import codecs
import json
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from urllib import error, parse, request


class LowcodeError(Exception):
    """Safe diagnostic: no credentials, response bodies, or reasoning text."""


class LowcodeTimeoutError(LowcodeError):
    """A timeout is explicit so backends can return HTTP 504 without text matching."""


def _bad_json_constant(value):
    raise ValueError("Non-finite JSON number")


def _unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("Duplicate JSON property")
        result[key] = value
    return result


def strict_json(text):
    try:
        return json.loads(text, parse_constant=_bad_json_constant,
                          object_pairs_hook=_unique_object)
    except (ValueError, TypeError, RecursionError):
        raise LowcodeError("JSON格式无效；不自动去围栏、反转义或截取局部JSON。") from None


def _date(value, label):
    if not isinstance(value, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value):
        raise LowcodeError(label + "必须为YYYY-MM-DD。")
    try:
        return date.fromisoformat(value)
    except ValueError:
        raise LowcodeError(label + "不是有效日期。") from None


def _integer(value, label, minimum=0, maximum=None):
    if type(value) is not int or value < minimum or (maximum is not None and value > maximum):
        raise LowcodeError(label + "必须为允许范围内的整数。")
    return value


def check_context(context):
    if not isinstance(context, dict) or not isinstance(context.get("goal"), dict):
        raise LowcodeError("context与context.goal必须为对象。")
    if not isinstance(context.get("timezone"), str) or not context["timezone"].strip():
        raise LowcodeError("context.timezone不能为空。")
    _date(context.get("current_date"), "current_date")
    if "workspace_revision" in context:
        _integer(context["workspace_revision"], "workspace_revision")
    days = context.get("availability", [])
    if not isinstance(days, list):
        raise LowcodeError("availability必须为数组。")
    seen = set()
    for day in days:
        if not isinstance(day, dict):
            raise LowcodeError("availability元素必须为对象。")
        day_date = _date(day.get("date"), "availability.date")
        if day_date in seen:
            raise LowcodeError("日期预算重复，请由后端整理唯一预算。")
        seen.add(day_date)
        _integer(day.get("available_minutes", 0), "available_minutes", maximum=1440)
        if "existing_occupancy_minutes" in day:
            _integer(day["existing_occupancy_minutes"], "existing_occupancy_minutes")
    return context


def build_payload(context):
    check_context(context)
    try:
        # Workflow start-node variables belong in inputs. No top-level query.
        return json.dumps({"inputs": {"context": context}}, ensure_ascii=False,
                          allow_nan=False).encode("utf-8")
    except (ValueError, TypeError, RecursionError):
        raise LowcodeError("context包含无法编码为JSON的数据。") from None


def validate_candidate(candidate, context=None):
    """Internal schema + deterministic date/capacity checks; B still validates scope."""
    fields = {"outcome", "summary", "reasons", "questions", "tasks"}
    if not isinstance(candidate, dict) or set(candidate) != fields:
        raise LowcodeError("候选必须恰好包含五个业务字段。")
    outcome = candidate["outcome"]
    if outcome not in ("feasible", "infeasible", "needs_clarification"):
        raise LowcodeError("候选outcome无效。")
    if not isinstance(candidate["summary"], str) or not candidate["summary"]:
        raise LowcodeError("候选summary必须为非空字符串。")
    for name in ("reasons", "questions"):
        values = candidate[name]
        if not isinstance(values, list) or any(not isinstance(v, str) or not v for v in values):
            raise LowcodeError(name + "必须为非空字符串组成的数组。")
    tasks = candidate["tasks"]
    if not isinstance(tasks, list):
        raise LowcodeError("tasks必须为数组，不能是JSON字符串。")
    if outcome == "feasible" and (not tasks or candidate["questions"]):
        raise LowcodeError("feasible必须有任务且questions为空。")
    if outcome != "feasible" and tasks:
        raise LowcodeError("不可行或需澄清时tasks必须为空。")
    if outcome == "infeasible" and candidate["questions"]:
        raise LowcodeError("infeasible时questions必须为空。")
    if outcome == "needs_clarification" and not candidate["questions"]:
        raise LowcodeError("needs_clarification必须提出必要问题。")
    planned = {}
    task_fields = {"title", "estimated_minutes", "scheduled_date", "required", "notes"}
    for task in tasks:
        if not isinstance(task, dict) or set(task) != task_fields:
            raise LowcodeError("任务字段与内部Schema不符。")
        if not isinstance(task["title"], str) or not 1 <= len(task["title"]) <= 200:
            raise LowcodeError("任务title长度无效。")
        if not isinstance(task["notes"], str) or len(task["notes"]) > 2000:
            raise LowcodeError("任务notes类型或长度无效。")
        if type(task["required"]) is not bool:
            raise LowcodeError("任务required必须为布尔值。")
        minutes = _integer(task["estimated_minutes"], "estimated_minutes", 1, 1440)
        day = _date(task["scheduled_date"], "scheduled_date")
        planned[day] = planned.get(day, 0) + minutes
    if context is not None:
        check_context(context)
        if tasks:
            current = _date(context["current_date"], "current_date")
            deadline = _date(context["goal"].get("deadline"), "deadline")
            budgets = {_date(d["date"], "date"): d for d in context.get("availability", [])}
            for day, minutes in planned.items():
                if not current <= day <= deadline or day not in budgets:
                    raise LowcodeError("任务日期越界或缺少该日明确预算。")
                budget = budgets[day]
                if "existing_occupancy_minutes" not in budget:
                    raise LowcodeError("现有占用未知，不能确认该日容量。")
                if minutes + budget["existing_occupancy_minutes"] > budget.get("available_minutes", 0):
                    raise LowcodeError("任务加现有占用超过当日预算。")
    return candidate


def parse_page_output(output, context=None):
    """For offline console evidence only. Not a fallback for live SSE decoding."""
    if not isinstance(output, dict) or not isinstance(output.get("responseContent"), str):
        raise LowcodeError("结束节点输出缺少responseContent字符串。")
    return validate_candidate(strict_json(output["responseContent"]), context)


def iter_sse(chunks, max_bytes=8 * 1024 * 1024):
    """UTF-8/BOM, CR/LF/CRLF, comments, multi-line data; bounded memory."""
    decoder = codecs.getincrementaldecoder("utf-8-sig")("strict")
    buffer, data, event = "", [], ""
    size = 0

    def record(line):
        nonlocal data, event
        if line == "":
            item = (event, "\n".join(data)) if data else None
            data, event = [], ""
            return item
        if line.startswith(":"):
            return None
        key, sep, value = line.partition(":")
        if sep and value.startswith(" "):
            value = value[1:]
        if key == "data":
            data.append(value)
        elif key == "event":
            event = value
        return None

    try:
        for chunk in chunks:
            size += len(chunk)
            if size > max_bytes:
                raise LowcodeError("响应超过允许大小，已停止读取。")
            buffer += decoder.decode(chunk)
            while True:
                match = re.search(r"\r\n|\r|\n", buffer)
                if match is None or (match.group() == "\r" and match.end() == len(buffer)):
                    break
                line, buffer = buffer[:match.start()], buffer[match.end():]
                item = record(line)
                if item is not None:
                    yield item
        buffer += decoder.decode(b"", final=True)
        if buffer.endswith("\r"):
            item = record(buffer[:-1])
            buffer = ""
            if item is not None:
                yield item
        if buffer or data:
            raise LowcodeError("SSE响应在完整记录结束前中断。")
    except UnicodeError:
        raise LowcodeError("响应不是有效UTF-8。") from None


def parse_workflow_stream(chunks, context=None, max_bytes=8 * 1024 * 1024):
    final_candidate = None
    count = 0
    for event_name, text in iter_sse(chunks, max_bytes):
        count += 1
        if count > 10000:
            raise LowcodeError("响应事件数量超限。")
        envelope = strict_json(text)
        if not isinstance(envelope, dict):
            raise LowcodeError("SSE事件必须为对象。")
        kind = envelope.get("event", event_name)
        data = envelope.get("data", {})
        if kind in ("error", "exception", "node_wait"):
            raise LowcodeError("云端执行失败或等待输入；不返回中间候选。")
        if (kind == "node_finished" and isinstance(data, dict)
                and isinstance(data.get("status"), dict) and data["status"].get("code") == 2):
            raise LowcodeError("工作流节点执行失败。")
        if kind == "workflow_finished":
            if final_candidate is not None:
                raise LowcodeError("存在多个工作流结束事件，需核对实际协议。")
            if not isinstance(data, dict) or not isinstance(data.get("status"), dict):
                raise LowcodeError("工作流结束事件缺少状态。")
            status = data["status"]
            if type(status.get("code")) is not int or status["code"] != 1 or status.get("desc") != "succeeded":
                raise LowcodeError("工作流未成功结束。")
            # Only the documented FINAL outputs.responseContent path is accepted.
            final_candidate = parse_page_output(data.get("outputs"), context)
        elif kind == "end":
            if final_candidate is None:
                raise LowcodeError("流已结束，但没有成功工作流最终输出。")
            return final_candidate
        # Never inspect message/reasoning/node outputs for a substitute candidate.
    raise LowcodeError("响应缺少完整的workflow_finished/end结束事件。")


@dataclass(frozen=True)
class LowcodeConfig:
    invoke_url: str
    api_key: str = field(repr=False)
    timeout_seconds: float = 60
    max_response_bytes: int = 8 * 1024 * 1024

    def __post_init__(self):
        if not isinstance(self.invoke_url, str) or any(ch.isspace() or ord(ch) < 32 for ch in self.invoke_url):
            raise LowcodeError("低代码调用URL不得包含空白或控制字符。")
        try:
            url = parse.urlsplit(self.invoke_url)
            port = url.port
        except (ValueError, TypeError, AttributeError):
            raise LowcodeError("低代码调用URL无效。") from None
        if (url.scheme != "https" or not url.hostname or url.username or url.password
                or url.query or url.fragment or port not in (None, 443)
                or not re.fullmatch(r"/runtimes/[A-Za-z0-9_-]{1,64}/invocations", url.path)):
            raise LowcodeError("请填写新低代码部署的完整HTTPS调用URL，不带凭据、查询或片段。")
        if (not isinstance(self.api_key, str) or not self.api_key.strip()
                or self.api_key != self.api_key.strip() or "\r" in self.api_key or "\n" in self.api_key
                or any(not 33 <= ord(ch) <= 126 for ch in self.api_key)
                or self.api_key.lower().startswith("bearer ")):
            raise LowcodeError("请在独立私密配置中填写原始API Key，不含Bearer前缀或换行。")
        if type(self.timeout_seconds) not in (float, int) or not 1 <= self.timeout_seconds <= 300:
            raise LowcodeError("timeout_seconds必须为1至300秒。")
        _integer(self.max_response_bytes, "max_response_bytes", 1024, 32 * 1024 * 1024)

    @classmethod
    def from_file(cls, path):
        try:
            values = strict_json(Path(path).read_text(encoding="utf-8-sig"))
        except (OSError, UnicodeError):
            raise LowcodeError("无法读取独立低代码私密配置；请先初始化并由用户填写。") from None
        allowed = {"invoke_url", "api_key", "auth_type", "timeout_seconds", "max_response_bytes"}
        if not isinstance(values, dict) or set(values) - allowed or values.get("auth_type") != "api_key":
            raise LowcodeError("当前适配仅支持已核对的API Key认证；不读取IAM或旧方案配置。")
        try:
            return cls(**{k: v for k, v in values.items() if k != "auth_type"})
        except (TypeError, ValueError):
            raise LowcodeError("独立低代码配置字段不完整或无效。") from None


class _NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise LowcodeError("调用地址发生重定向，已停止；不转发凭据。")


class LowcodeInitialPlanner:
    def __init__(self, config, *, opener=None):
        self.config = config
        self._opener = opener or request.build_opener(_NoRedirect())

    def generate_initial_plan(self, context):
        """Exactly one paid-capable request, no retries, no database writes."""
        config = self.config
        payload = build_payload(context)
        req = request.Request(config.invoke_url, data=payload, method="POST", headers={
            "Content-Type": "application/json; charset=utf-8",
            "Accept": "text/event-stream",
            "Authorization": "Bearer " + config.api_key,
            "X-Invoke-Mode": "published",
            "x-hw-agentarts-session-id": str(uuid.uuid4()),
            "X-Request-Id": str(uuid.uuid4()),
        })
        deadline = time.monotonic() + config.timeout_seconds
        try:
            with self._opener.open(req, timeout=config.timeout_seconds) as response:
                if response.status != 200:
                    raise LowcodeError("低代码接口HTTP状态异常：" + str(response.status))
                if response.headers.get_content_type() != "text/event-stream":
                    raise LowcodeError("响应不是文档约定的SSE；需核对实际部署协议。")

                def chunks():
                    while True:
                        if time.monotonic() > deadline:
                            raise LowcodeTimeoutError("低代码调用超时；未自动重试。")
                        chunk = response.read1(4096)
                        if time.monotonic() > deadline:
                            raise LowcodeTimeoutError("低代码调用超时；未自动重试。")
                        if not chunk:
                            return
                        yield chunk

                return parse_workflow_stream(chunks(), context, config.max_response_bytes)
        except LowcodeError:
            raise
        except error.HTTPError as exc:
            raise LowcodeError("低代码接口HTTP错误：" + str(exc.code) + "；未重试。") from None
        except TimeoutError:
            raise LowcodeTimeoutError("低代码调用超时；未自动重试。") from None
        except error.URLError as exc:
            if isinstance(exc.reason, TimeoutError):
                raise LowcodeTimeoutError("低代码调用超时；未自动重试。") from None
            raise LowcodeError("低代码接口连接失败；未重试，不输出凭据或原始响应。") from None
        except OSError:
            raise LowcodeError("低代码接口连接失败或超时；未重试，不输出凭据或原始响应。") from None
