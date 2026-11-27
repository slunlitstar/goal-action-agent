"""测试夹具：使用独立临时数据库，与真实 data/app.db 隔离。"""
from __future__ import annotations

import os
import sys
import tempfile
import uuid
from datetime import datetime
from zoneinfo import ZoneInfo
from pathlib import Path

import pytest

# 把 backend 目录加入模块路径，使 `import app` 可用
_BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(_BACKEND_DIR))

# 必须在导入应用前设置临时数据库与模拟适配器
_tmp_dir = Path(tempfile.mkdtemp(prefix="gaa_test_"))
_db_file = _tmp_dir / "test.db"
os.environ["DATABASE_URL"] = f"sqlite:///{_db_file.as_posix()}"
os.environ["PLANNER_PROVIDER"] = "mock"
os.environ["APP_ACCESS_PASSWORD"] = ""
os.environ["APP_ENV"] = "test"
os.environ["APP_LOAD_DOTENV"] = "false"

from fastapi.testclient import TestClient  # noqa: E402

import app.db.models  # noqa: E402,F401  注册全部模型
from app.db.base import Base  # noqa: E402
from app.db.session import engine  # noqa: E402
from app.main import app  # noqa: E402

# 直接在临时库建表（测试不依赖 Alembic）
Base.metadata.create_all(bind=engine)


class ApiClient(TestClient):
    def request(self, method, url, **kwargs):
        if method.upper() in ("POST", "PATCH", "DELETE"):
            headers = dict(kwargs.pop("headers", {}) or {})
            if not any(k.lower() == "idempotency-key" for k in headers):
                headers["Idempotency-Key"] = str(uuid.uuid4())
            kwargs["headers"] = headers
        return super().request(method, url, **kwargs)


@pytest.fixture(autouse=True)
def fixed_clock(monkeypatch):
    now = datetime(2026, 11, 16, 10, tzinfo=ZoneInfo("Asia/Shanghai"))
    for module in ("app.services.goals", "app.services.proposals", "app.api.v1.workspace_views"):
        monkeypatch.setattr(module + ".server_now", lambda: now)


@pytest.fixture
def client() -> TestClient:
    """每个用例前清空所有表，保证用例相互独立。"""
    with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(table.delete())
    return ApiClient(app)
