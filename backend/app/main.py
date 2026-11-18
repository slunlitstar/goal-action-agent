"""FastAPI 应用入口。

启动（backend 目录下）：
    uv run uvicorn app.main:app --reload --port 8000
文档：http://127.0.0.1:8000/docs
所有业务接口统一挂载在 /api/v1 下。
"""
from __future__ import annotations

from fastapi import FastAPI

from app.api.v1.router import api_router
from app.core.errors import register_exception_handlers
from app.core.request_guards import register_request_guards


def create_app() -> FastAPI:
    app = FastAPI(
        title="goal-action-agent backend",
        description="华为ICT创新赛：动态目标与行动管理应用后端（成员B）",
        version="0.1.0",
    )
    register_exception_handlers(app)
    register_request_guards(app)
    app.include_router(api_router, prefix="/api/v1")
    return app


app = create_app()
