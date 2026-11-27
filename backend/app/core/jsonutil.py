"""日期感知的 JSON 序列化工具。

SQLAlchemy 的 JSON 列与错误响应都可能携带 date/datetime，
统一在此转换为 ISO 字符串（datetime 为 RFC3339），避免 TypeError。
"""
from __future__ import annotations

import json
from datetime import date, datetime


def _default(obj):
    if isinstance(obj, datetime):
        return obj.isoformat()
    if isinstance(obj, date):
        return obj.isoformat()
    raise TypeError(
        f"Object of type {obj.__class__.__name__} is not JSON serializable"
    )


def json_dumps(obj, **kwargs) -> str:
    kwargs.setdefault("default", _default)
    return json.dumps(obj, **kwargs)
