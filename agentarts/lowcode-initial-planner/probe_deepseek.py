"""Read-only official model discovery, independent of workflow invocation."""
import json
import re
from pathlib import Path
from urllib import error, request

from lowcode_client import LowcodeError, _NoRedirect, strict_json


def probe_models(config_path, *, opener=None):
    try:
        values = strict_json(Path(config_path).read_text(encoding="utf-8-sig"))
    except OSError:
        raise LowcodeError("请先由用户填写独立DeepSeek诊断配置。") from None
    if not isinstance(values, dict) or set(values) != {"api_key"}:
        raise LowcodeError("DeepSeek诊断配置仅应包含api_key字段。")
    key = values["api_key"]
    if (not isinstance(key, str) or not key or key.lower().startswith("bearer ")
            or any(not 33 <= ord(ch) <= 126 for ch in key)):
        raise LowcodeError("请填写本次低代码专用的完整DeepSeek原始Key。")
    req = request.Request("https://api.deepseek.com/models", method="GET", headers={
        "Authorization": "Bearer " + key, "Accept": "application/json",
    })
    client = opener or request.build_opener(_NoRedirect())
    try:
        with client.open(req, timeout=20) as response:
            if response.status != 200:
                return {"http_status": response.status, "check": "model_list_not_available"}
            body = response.read(512 * 1024 + 1)
            if len(body) > 512 * 1024:
                raise LowcodeError("模型列表响应大小异常，未输出原始内容。")
            envelope = strict_json(body)
            if not isinstance(envelope, dict) or not isinstance(envelope.get("data"), list):
                raise LowcodeError("模型列表结构不符，未输出原始内容。")
            models = []
            for item in envelope["data"]:
                name = item.get("id") if isinstance(item, dict) else None
                if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9._:/-]{1,128}", name) or key in name:
                    raise LowcodeError("模型标识格式异常，未输出原始内容。")
                models.append(name)
            return {"http_status": 200, "models": sorted(set(models)),
                    "deepseek_flash_listed": "deepseek-flash" in models,
                    "generation_requests": 0}
    except error.HTTPError as exc:
        # Do not echo a server error body: it could repeat credential fragments.
        return {"http_status": exc.code, "check": "model_list_not_available",
                "generation_requests": 0}
    except (error.URLError, OSError, TimeoutError):
        raise LowcodeError("DeepSeek官网连接失败或超时；未重试，不输出密钥。") from None
