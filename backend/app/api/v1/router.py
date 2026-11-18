"""v1 路由汇总。"""
from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import goals, health, proposals

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(goals.router)
api_router.include_router(proposals.router)
