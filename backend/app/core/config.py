"""应用配置：全部来自环境变量，默认值面向本地开发。

约定（见 docs/handoff/01 共同开发约定）：
- 第一版单演示工作区，时区固定 Asia/Shanghai；
- SQLite 使用持久文件，不使用内存库或临时文件；
- 真实密钥只通过环境变量或 .env 注入，绝不写入仓库。
"""
from __future__ import annotations

import os
import json
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv

# backend/ 目录（本文件位于 app/core/config.py，向上两级）
BASE_DIR = Path(__file__).resolve().parents[2]
# 数据文件目录（SQLite 等），不提交 Git
DATA_DIR = BASE_DIR / "data"

# 在读取配置前加载本地 .env（若存在）
if os.getenv("APP_LOAD_DOTENV", "true").lower() != "false":
    load_dotenv(BASE_DIR / ".env")


class Settings:
    """运行期配置快照。"""

    def __init__(self) -> None:
        self.app_env: str = os.getenv("APP_ENV", "development").strip().lower()
        self.timezone: str = "Asia/Shanghai"

        # 数据库：默认持久化 SQLite 文件
        DATA_DIR.mkdir(parents=True, exist_ok=True)
        default_db = f"sqlite:///{(DATA_DIR / 'app.db').as_posix()}"
        self.database_url: str = os.getenv("DATABASE_URL", default_db)

        # 模型适配器选择：mock | agentarts (Managed) | lowcode
        # 平台入站密钥未交接前默认 mock，不能伪称已接通真实平台
        self.planner_provider: str = os.getenv("PLANNER_PROVIDER", "mock").strip().lower()
        self.lowcode_config_file: str = os.getenv("LOWCODE_CONFIG_FILE", "").strip()

        # AgentArts 平台配置（来源：agentarts/initial-planner/B后端交接.md）
        self.agentarts_endpoint: str = os.getenv("AGENTARTS_ENDPOINT", "").strip()
        self.agentarts_api_key: str = os.getenv("AGENTARTS_API_KEY", "").strip()
        self.agentarts_agent_name: str = os.getenv("AGENTARTS_AGENT_NAME", "initial-planner-v1").strip()
        # 外部调用“总超时”预算（秒），不是每次读超时，避免心跳无限延长
        self.agentarts_timeout_seconds: int = int(os.getenv("AGENTARTS_TIMEOUT_SECONDS", "60"))

        # 访问门禁与加密密钥（后续会话/设置阶段启用，骨架先读取）
        self.access_password: str = os.getenv("APP_ACCESS_PASSWORD", "")
        self.encryption_key: str = os.getenv("APP_ENCRYPTION_KEY", "")

        # A0 发布 API（普通聊天/A2/A3/A4 统一入口，2026-11-24 接入资料）
        # 入站 Key 与底层模型服务 Key 不同，仅服务端私密配置，不进前端/Git/日志
        self.a0_invoke_url: str = os.getenv("A0_INVOKE_URL", "").strip()
        self.a0_api_key: str = os.getenv("A0_API_KEY", "").strip()
        self.a0_invoke_mode: str = os.getenv("A0_INVOKE_MODE", "published").strip()
        self.a0_timeout_seconds: int = int(os.getenv("A0_TIMEOUT_SECONDS", "60"))
        self.a0_max_response_bytes: int = 8 * 1024 * 1024
        # A separate private file avoids copying credentials into source or browser config.
        self.a0_config_file = os.getenv("A0_CONFIG_FILE", "").strip()
        if self.a0_config_file:
            try:
                values = json.loads(Path(self.a0_config_file).read_text(encoding="utf-8-sig"))
                self.a0_invoke_url = values["invoke_url"]
                self.a0_api_key = values["api_key"]
                self.a0_timeout_seconds = int(values.get("timeout_seconds", 120))
                self.a0_max_response_bytes = int(values.get("max_response_bytes", 8388608))
            except (OSError, ValueError, KeyError, TypeError):
                from app.core.errors import NotConfiguredError
                raise NotConfiguredError("A0 私密配置文件缺失或格式错误。") from None

    @property
    def is_production(self) -> bool:
        return self.app_env == "production"

    @property
    def is_mock(self) -> bool:
        return self.planner_provider == "mock"


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """单例配置，避免重复解析环境变量。"""
    return Settings()
