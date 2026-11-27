"""数据库引擎与会话工厂。

SQLite 第一版单进程使用；check_same_thread=False 允许 FastAPI 线程池访问。
短事务、每请求一个会话，外部模型调用不在事务内等待。
"""
from __future__ import annotations

from collections.abc import Generator

from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import get_settings
from app.core.jsonutil import json_dumps

_settings = get_settings()

_is_sqlite = _settings.database_url.startswith("sqlite")

# SQLite 需要 check_same_thread=False；timeout 设 busy_timeout（秒），
# 让锁等待自动重试而不是立即报 database is locked。
_connect_args = (
    {"check_same_thread": False, "timeout": 30}
    if _is_sqlite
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


if _is_sqlite:
    @event.listens_for(engine, "connect")
    def _set_sqlite_pragma(dbapi_connection, connection_record):
        cursor = dbapi_connection.cursor()
        # WAL：单写多读，显著降低写锁与读互斥；synchronous=NORMAL 兼顾安全与性能
        cursor.execute("PRAGMA journal_mode=WAL")
        cursor.execute("PRAGMA synchronous=NORMAL")
        cursor.execute("PRAGMA busy_timeout=30000")
        cursor.close()

SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False, future=True)


def get_db() -> Generator[Session, None, None]:
    """FastAPI 依赖：提供请求级会话并在结束时关闭。"""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()
