"""Single-process demo sessions: opaque HttpOnly cookies; restart logs users out."""
import hashlib
import secrets
import threading
import time

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.orm import Session

from app.core.config import get_settings
from app.core.errors import AppError, UnauthorizedError
from app.core.meta import envelope
from app.db.session import get_db
from app.services.workspace import get_revision

router = APIRouter(tags=["session"])
COOKIE = "gaa_session"
TTL = 8 * 60 * 60
_lock = threading.Lock()
_sessions: dict[str, tuple[float, str]] = {}
_failures: dict[str, list[float]] = {}


def _digest(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()


def authenticated(request: Request) -> bool:
    settings = get_settings()
    if not settings.access_password:
        local_hosts = {"localhost", "127.0.0.1", "::1"}
        if settings.app_env == "test":
            local_hosts.add("testserver")
        return (not settings.is_production and request.client.host in ("127.0.0.1", "::1", "testclient")
                and request.url.hostname in local_hosts)
    token = request.cookies.get(COOKIE, "")
    with _lock:
        now = time.monotonic()
        for key, (expiry, _) in list(_sessions.items()):
            if expiry <= now:
                del _sessions[key]
        session = _sessions.get(_digest(token))
        return bool(session and secrets.compare_digest(session[1], _digest(settings.access_password)))


def _state(request: Request):
    settings = get_settings()
    return {"authenticated": authenticated(request),
            "authentication_required": bool(settings.access_password) or settings.is_production}


class LoginInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    password: str = Field(max_length=1024)


@router.get("/session")
def get_session(request: Request, db: Session = Depends(get_db)):
    return envelope(_state(request), revision=get_revision(db), provider="none")


@router.post("/session")
def login(payload: LoginInput, request: Request, response: Response, db: Session = Depends(get_db)):
    settings = get_settings()
    if settings.is_production and not settings.access_password:
        raise AppError("NOT_CONFIGURED", "部署环境尚未配置工作区访问密码。", 503)
    if settings.access_password:
        address = request.client.host
        now = time.monotonic()
        with _lock:
            attempts = [t for t in _failures.get(address, []) if now - t < 60]
            if len(attempts) >= 5:
                raise AppError("RATE_LIMITED", "尝试次数过多，请稍后重试。", 429)
            if not secrets.compare_digest(_digest(payload.password), _digest(settings.access_password)):
                _failures[address] = [*attempts, now]
                raise UnauthorizedError("访问密码错误。")
            _failures.pop(address, None)
            token = secrets.token_urlsafe(32)
            _sessions[_digest(token)] = (now + TTL, _digest(settings.access_password))
        response.set_cookie(COOKIE, token, max_age=TTL, httponly=True,
                            secure=settings.is_production, samesite="strict", path="/api")
    return envelope({"authenticated": True, "authentication_required": bool(settings.access_password)},
                    revision=get_revision(db), provider="none")


@router.delete("/session")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    with _lock:
        _sessions.pop(_digest(request.cookies.get(COOKIE, "")), None)
    response.delete_cookie(COOKIE, path="/api")
    return envelope({"ok": True, "message": "已退出会话。"}, revision=get_revision(db), provider="none")
