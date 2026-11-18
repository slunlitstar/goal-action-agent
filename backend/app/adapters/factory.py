"""适配器工厂：按配置选择规划实现。"""
from __future__ import annotations

from app.adapters.base import PlannerAdapter
from app.adapters.mock import MockAdapter
from app.adapters.agentarts import AgentArtsAdapter
from app.adapters.lowcode import LowcodeAdapter
from app.core.config import Settings
from app.core.errors import NotConfiguredError


def get_planner(settings: Settings) -> PlannerAdapter:
    """平台密钥未交接时默认返回明确标识的 MockAdapter。"""
    if settings.is_mock:
        return MockAdapter()
    if settings.planner_provider == "lowcode":
        return LowcodeAdapter(settings)
    if settings.planner_provider == "agentarts":
        return AgentArtsAdapter(settings)
    raise NotConfiguredError("PLANNER_PROVIDER 只支持 mock、agentarts 或 lowcode。")
