"""One optional A0 HTTP probe; default offline, no retries or business writes.

This captures the actual protocol privately. It is not a production adapter and
does not interpret a child workflow's success as overall A0 business success.
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import re
import sys
import time
import uuid
from pathlib import Path
from urllib import error, request

CLIENT = Path(__file__).resolve().parents[2] / "lowcode-initial-planner/lowcode_client.py"
SPEC = importlib.util.spec_from_file_location("_a0_probe_lowcode_helpers", CLIENT)
HELPERS = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = HELPERS
SPEC.loader.exec_module(HELPERS)


def build_payload():
    return json.dumps({"inputs": {
        "query": "你好，今天有点累，想先聊聊，不用安排计划。",
        "context_json": "{}",
    }}, ensure_ascii=False, allow_nan=False).encode("utf-8")


def response_summary(body, content_type):
    result = {"content_type": content_type, "bytes_received": len(body),
              "business_result_verified": False}
    if content_type == "text/event-stream":
        counts = {}
        for event_name, data in HELPERS.iter_sse([body]):
            envelope = HELPERS.strict_json(data)
            kind = envelope.get("event", event_name) if isinstance(envelope, dict) else "unknown"
            if not isinstance(kind, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", kind):
                kind = "unknown"
            counts[kind] = counts.get(kind, 0) + 1
        result["event_counts"] = counts
    elif content_type == "application/json":
        value = HELPERS.strict_json(body.decode("utf-8-sig"))
        result["json_root_type"] = type(value).__name__
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", required=True)
    parser.add_argument("--invoke", action="store_true", help="Make exactly one paid-capable request")
    args = parser.parse_args()
    config_path = Path(args.config).resolve()
    # Raw replies may contain private material/reasoning. Keep them only in the
    # repository's ignored .private directory, never alongside public examples.
    private_root = Path(__file__).resolve().parents[3] / ".private"
    if config_path.parent != private_root.resolve() or not config_path.is_file():
        raise HELPERS.LowcodeError("配置须为仓库.private目录下的独立文件。")
    if not args.invoke:
        values = HELPERS.strict_json(config_path.read_text(encoding="utf-8-sig"))
        print(json.dumps({"network_called": False,
                          "key_present": bool(values.get("api_key")),
                          "request_body": json.loads(build_payload())}, ensure_ascii=False))
        return
    config = HELPERS.LowcodeConfig.from_file(config_path)
    req = request.Request(config.invoke_url, data=build_payload(), method="POST", headers={
        "Content-Type": "application/json; charset=utf-8",
        "Accept": "text/event-stream, application/json",
        "Authorization": "Bearer " + config.api_key,
        "X-Invoke-Mode": "published",
        "x-hw-agentarts-session-id": str(uuid.uuid4()),
        "X-Request-Id": str(uuid.uuid4()),
    })
    opener = request.build_opener(HELPERS._NoRedirect())
    deadline = time.monotonic() + config.timeout_seconds
    with opener.open(req, timeout=config.timeout_seconds) as response:
        content_type = response.headers.get_content_type()
        body = bytearray()
        while True:
            if time.monotonic() > deadline:
                raise HELPERS.LowcodeError("读取超时；没有自动重试。")
            chunk = response.read1(4096)
            if not chunk:
                break
            body.extend(chunk)
            if len(body) > config.max_response_bytes:
                raise HELPERS.LowcodeError("响应超出大小限制；没有自动重试。")
        output = private_root / ("a0-response-" + uuid.uuid4().hex + ".bin")
        with output.open("xb") as handle:
            handle.write(body)
        # Never print raw responses, credentials or reasoning.
        summary = response_summary(bytes(body), content_type)
        summary.update({"network_called": True, "http_status": response.status,
                        "private_response_file": str(output)})
        print(json.dumps(summary, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except error.HTTPError as exc:
        print(json.dumps({"error": "HTTP_ERROR", "status": exc.code,
                          "retried": False}))
        sys.exit(1)
    except (HELPERS.LowcodeError, OSError, ValueError, TypeError):
        print(json.dumps({"error": "配置、连接或响应检查失败；未重试，不输出凭据或响应正文。"}, ensure_ascii=False))
        sys.exit(1)
