"""健康检查路由。"""
from __future__ import annotations

from fastapi import APIRouter

from app.core.meta import envelope

router = APIRouter(tags=["health"])


@router.get("/health")
def health() -> dict:
    """存活探针：不返回任何密钥或配置信息。"""
    return envelope({"status": "ok"}, revision=0, provider="none")
