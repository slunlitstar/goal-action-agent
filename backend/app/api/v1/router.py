"""v1 路由汇总。"""
from __future__ import annotations

from fastapi import APIRouter

from app.api.v1 import (
    calendar,
    experiences,
    feedback,
    goals,
    health,
    messages,
    model_configs,
    proposals,
    session,
    settings,
    workspace_data,
    workspace_views,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(goals.router)
api_router.include_router(proposals.router)
api_router.include_router(feedback.router)
api_router.include_router(session.router)
api_router.include_router(workspace_views.router)
api_router.include_router(settings.router)
api_router.include_router(calendar.router)
api_router.include_router(messages.router)
api_router.include_router(model_configs.router)
api_router.include_router(experiences.router)
api_router.include_router(workspace_data.router)
