"""数据库引擎与会话工厂。

SQLite 第一版单进程使用；check_same_thread=False 允许 FastAPI 线程池访问。
短事务、每请求一个会话，外部模型调用不在事务内等待。
"""
from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.jsonutil import json_dumps

_settings = get_settings()

# SQLite 需要 check_same_thread=False；其他后端忽略该参数
_connect_args = (
    {"check_same_thread": False}
    if _settings.database_url.startswith("sqlite")
    else {}
)

engine = create_engine(
    _settings.database_url,
    connect_args=_connect_args,
    pool_pre_ping=True,
    future=True,
    # 让 JSON 列能序列化 payload 中的 date/datetime
    json_serializer=json_dumps,
)

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)


def get_db() -> Generator[Session, None, None]:
    """FastAPI 依赖：提供请求级会话并在结束时关闭。"""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
