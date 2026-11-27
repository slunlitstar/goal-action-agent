"""响应 Meta 构建：request_id、revision、provider、simulated、server_time。

Meta 字段以 contracts/openapi.json 的 components/schemas/Meta 为准。
"""
from __future__ import annotations

import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

TIMEZONE_NAME = "Asia/Shanghai"


def new_request_id() -> str:
    return str(uuid.uuid4())


def server_now() -> datetime:
    """当前 Asia/Shanghai 时间（带时区），Pydantic 序列化后为 RFC3339。"""
    return datetime.now(ZoneInfo(TIMEZONE_NAME))


def build_meta(
    revision: int,
    provider: str,
    simulated: bool = False,
    request_id: str | None = None,
) -> dict:
    return {
        "request_id": request_id or new_request_id(),
        "revision": revision,
        "provider": provider,
        "simulated": simulated,
        "server_time": server_now(),
    }


def envelope(data: dict, revision: int, provider: str, simulated: bool = False) -> dict:
    """统一成功响应包装：{"data": ..., "meta": ...}。"""
    return {"data": data, "meta": build_meta(revision, provider, simulated)}
