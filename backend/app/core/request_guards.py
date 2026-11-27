"""Initial-flow request guards and durable at-most-once idempotency reservations.

A reservation survives an uncertain/crashed call: the same key never invokes the
model a second time. Success is replayable; unresolved reservations return 409.

聊天 POST 属非业务写：不把响应正文写入持久幂等表，改用进程内短时去重，
仅记录状态（in_progress/done），避免关闭留存时聊天正文绕道落库。
"""
import hashlib
import json
import uuid
from urllib.parse import urlsplit

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, Response
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.api.v1.session import authenticated
from app.core.config import get_settings
from app.core.meta import build_meta
from app.db.models import IdempotencyRecord
from app.db.session import SessionLocal


def _error(code: str, message: str, status: int):
    return JSONResponse(jsonable_encoder({"error": {"code": code, "message": message},
                        "meta": build_meta(0, "none")}), status_code=status)


# 聊天路径的进程内短时去重：idempotency_key -> 状态；不保存任何正文
_short_locks: dict[str, str] = {}


def _is_chat_post(path: str, method: str) -> bool:
    return (
        method == "POST"
        and "/goals/" in path
        and path.endswith("/messages")
    )


def _is_review_post(path: str, method: str) -> bool:
    # 复盘结果不持久化、不 bump，正文同样不进持久幂等表
    return (
        method == "POST"
        and "/goals/" in path
        and path.endswith("/reviews")
    )


def register_request_guards(app: FastAPI):
    @app.middleware("http")
    async def guard(request: Request, call_next):
        path = request.url.path
        if not path.startswith("/api/v1/"):
            return await call_next(request)
        settings = get_settings()
        if path not in ("/api/v1/health", "/api/v1/session"):
            if settings.is_production and not settings.access_password:
                return _error("NOT_CONFIGURED", "部署环境尚未配置工作区访问密码。", 503)
            if not authenticated(request):
                return _error("UNAUTHORIZED", "请先解锁工作区。", 401)
        if request.method not in ("POST", "PATCH", "DELETE"):
            return await call_next(request)
        # Browser mutations must originate from this host; no permissive CORS.
        origin = request.headers.get("origin")
        if origin and urlsplit(origin).netloc != request.headers.get("host"):
            return _error("FORBIDDEN", "不允许跨站写入请求。", 403)
        # Login has a separate rate limit and must never cache credentials/cookies.
        if path == "/api/v1/session":
            return await call_next(request)
        key = request.headers.get("Idempotency-Key", "")
        try:
            uuid.UUID(key)
        except ValueError:
            return _error("VALIDATION_ERROR", "写入请求必须提供 UUID 格式的 Idempotency-Key。", 422)

        # 聊天/复盘 POST：进程内短时去重，不读/不缓存正文到持久层
        if _is_chat_post(path, request.method) or _is_review_post(
            path, request.method
        ):
            state = _short_locks.get(key)
            if state is not None:
                # 进行中或已处理都不重复调用、不重放正文
                return _error(
                    "REQUEST_IN_PROGRESS",
                    "该消息已提交或已处理，请刷新查看，不会重复发送。",
                    409,
                )
            _short_locks[key] = "in_progress"
            try:
                return await call_next(request)
            finally:
                _short_locks[key] = "done"

        body = await request.body()
        scope = hashlib.sha256((request.method + " " + path).encode()).hexdigest()
        request_hash = hashlib.sha256(body).hexdigest()
        # Reserve in a separate short transaction before any billable call.
        with SessionLocal() as db:
            record = db.scalar(select(IdempotencyRecord).where(
                IdempotencyRecord.scope == scope, IdempotencyRecord.idempotency_key == key))
            if record is not None:
                if record.request_hash != request_hash:
                    return _error("IDEMPOTENCY_CONFLICT", "同一幂等键不能用于不同请求内容。", 409)
                if record.response_payload is None:
                    return _error("REQUEST_IN_PROGRESS", "该操作已提交或结果待核对，请刷新；不会自动重复调用模型。", 409)
                return JSONResponse(record.response_payload, status_code=record.status_code)
            record = IdempotencyRecord(scope=scope, idempotency_key=key,
                                       request_hash=request_hash, status_code=0)
            db.add(record)
            try:
                db.commit()
            except IntegrityError:
                return _error("REQUEST_IN_PROGRESS", "同一操作正在执行，请稍后核对结果。", 409)
            record_id = record.id
        response = await call_next(request)
        content = b"".join([chunk async for chunk in response.body_iterator])
        # Cache application responses, including sanitized failures. A replay
        # cannot create a second goal, proposal, or external request.
        try:
            payload = json.loads(content)
        except (ValueError, UnicodeDecodeError):
            return Response(content, status_code=response.status_code, headers=dict(response.headers))
        with SessionLocal() as db:
            record = db.get(IdempotencyRecord, record_id)
            record.response_payload = payload
            record.status_code = response.status_code
            db.commit()
        return Response(content, status_code=response.status_code, headers=dict(response.headers),
                        background=response.background)
