"""适配器工厂：按配置选择规划实现。"""
from __future__ import annotations

from app.adapters.base import PlannerAdapter
from app.adapters.mock import MockAdapter
from app.adapters.agentarts import AgentArtsAdapter
from app.core.config import Settings


def get_planner(settings: Settings) -> PlannerAdapter:
    """平台密钥未交接时默认返回明确标识的 MockAdapter。"""
    if settings.is_mock:
        return MockAdapter()
    return AgentArtsAdapter(settings)
