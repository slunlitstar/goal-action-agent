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


def get_workspace_planner(settings, db):
    from app.services.settings import ensure_app_settings
    from app.db.models import ModelConfig
    row=ensure_app_settings(db)
    if row.model_source=="custom":
        from app.services.model_configs import build_custom_adapter
        config=db.get(ModelConfig,row.custom_config_id)
        if not config or config.last_test_status!="passed":
            raise NotConfiguredError("自定义模型配置尚未就绪。")
        return build_custom_adapter(settings,db,config)
    return get_planner(settings)
