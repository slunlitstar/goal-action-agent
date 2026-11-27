"""Low-code workflow adapter, independent of Managed Agents credentials/protocol."""
from __future__ import annotations

import asyncio
import importlib.util
import sys
from functools import lru_cache
from pathlib import Path

from pydantic import ValidationError

from app.adapters.base import InternalPlanCandidate, PlannerAdapter
from app.core.config import Settings
from app.core.errors import ExternalFailureError, NotConfiguredError, TimeoutAppError


@lru_cache(maxsize=1)
def client_module():
    # Fixed repository-owned source. Never load code from the config file's path.
    source = Path(__file__).resolve().parents[3] / "agentarts/lowcode-initial-planner/lowcode_client.py"
    spec = importlib.util.spec_from_file_location("_gaa_lowcode_client", source)
    if spec is None or spec.loader is None:
        raise NotConfiguredError("缺少低代码调用模块，请保留完整仓库目录。")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module  # dataclasses needs this during module execution
    try:
        spec.loader.exec_module(module)
    except (OSError, ImportError):
        sys.modules.pop(spec.name, None)
        raise NotConfiguredError("无法加载低代码调用模块。") from None
    return module


class LowcodeAdapter(PlannerAdapter):
    provider_name = "agentarts"
    simulated = False

    def __init__(self, settings: Settings):
        self.config_file = settings.lowcode_config_file
        self.settings = settings

    async def generate_adjustment_plan(self, context: dict) -> InternalPlanCandidate:
        from app.adapters.roles import adjust
        return await adjust(self.settings, context)

    async def generate_initial_plan(self, context: dict) -> InternalPlanCandidate:
        if not self.config_file:
            raise NotConfiguredError("请通过 LOWCODE_CONFIG_FILE 指定独立低代码私密配置。")
        module = client_module()
        try:
            config = module.LowcodeConfig.from_file(self.config_file)
        except module.LowcodeError:
            raise NotConfiguredError("独立低代码配置缺失或无效，请核对文件与 API Key 认证。") from None
        try:
            # urllib is blocking. One worker request, no retry and no mock fallback.
            result = await asyncio.to_thread(
                module.LowcodeInitialPlanner(config).generate_initial_plan, context
            )
            module.validate_candidate(result, context)
            return InternalPlanCandidate.model_validate(result)
        except module.LowcodeTimeoutError:
            raise TimeoutAppError("低代码调用超时；未重试，请先核对本次执行结果。") from None
        except (module.LowcodeError, ValidationError):
            raise ExternalFailureError("低代码调用失败或候选校验未通过；未重试，未保存草案。") from None
