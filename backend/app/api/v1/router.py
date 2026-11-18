"""v1 路由汇总。"""
from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import goals, health, proposals, session, workspace_views

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(goals.router)
api_router.include_router(proposals.router)
api_router.include_router(session.router)
api_router.include_router(workspace_views.router)
