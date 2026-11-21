"""工作区设置服务：单行 AppSettings 的确保、读取与更新。

规则（见 03 文档第 2、7 节）：
- 设置 PATCH 不直接改变目标/任务/反馈/预算，不提升业务 revision；
- 切换到 custom 必须 confirm_external_processing=true，且指向已通过测试的配置；
- 删除启用配置等场景由 model_config 服务调用本模块切回默认。
"""
from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.config import Settings as AppConfig
from app.core.errors import ConflictError, NotFoundError, ValidationAppError
from app.db.models import AppSettings, ChangeRecord, ModelConfig
from app.schemas.settings import Settings as PublicSettings, SettingsPatch

_SINGLETON_ID = 1


def ensure_app_settings(db: Session) -> AppSettings:
    """确保单行设置存在，首次访问写入默认值。"""
    row = db.scalar(
        select(AppSettings)
        .where(AppSettings.id == _SINGLETON_ID)
        .execution_options(populate_existing=True)
    )
    if row is None:
        row = AppSettings(
            id=_SINGLETON_ID,
            model_source="agentarts",
            custom_config_id=None,
            store_conversation_history=True,
        )
        db.add(row)
        db.flush()
    return row


def _provider_status(
    cfg: AppConfig, row: AppSettings, db: Session
) -> tuple[bool, bool]:
    """返回 (default_provider_ready, default_provider_simulated)。"""
    if row.model_source == "custom":
        # 自定义是真实 HTTPS 服务（非模拟）；就绪取决于测试是否通过
        config = (
            db.get(ModelConfig, row.custom_config_id)
            if row.custom_config_id
            else None
        )
        return (
            bool(config and config.last_test_status == "passed"),
            False,
        )
    # 默认平台：mock 为模拟且总是就绪；lowcode 对外为真实 agentarts
    if cfg.planner_provider == "mock":
        return True, True
    return True, False


def get_settings_detail(cfg: AppConfig, db: Session) -> dict:
    """组装对外 Settings。"""
    row = ensure_app_settings(db)
    ready, simulated = _provider_status(cfg, row, db)
    return PublicSettings(
        model_source=row.model_source,
        custom_config_id=row.custom_config_id,
        store_conversation_history=row.store_conversation_history,
        default_provider_ready=ready,
        default_provider_simulated=simulated,
    ).model_dump()


def reset_to_default(db: Session) -> None:
    """删除启用配置等情况下切回默认平台（不 bump，由调用方决定事务）。"""
    row = ensure_app_settings(db)
    row.model_source = "agentarts"
    row.custom_config_id = None


def update_settings(
    cfg: AppConfig, db: Session, payload: SettingsPatch
) -> dict:
    """应用设置更新，返回更新后的对外 Settings（不提升 revision）。"""
    row = ensure_app_settings(db)

    # 留存偏好直接更新
    if payload.store_conversation_history is not None:
        row.store_conversation_history = payload.store_conversation_history

    # 目标自定义配置（先解析，供后续启用校验）
    target_config_id = row.custom_config_id
    if payload.custom_config_id is not None:
        if db.get(ModelConfig, payload.custom_config_id) is None:
            raise NotFoundError(
                "自定义模型配置不存在。",
                {"config_id": payload.custom_config_id},
            )
        target_config_id = payload.custom_config_id
        row.custom_config_id = target_config_id

    # 模型来源切换
    new_source = payload.model_source
    if new_source is not None:
        if new_source == "custom":
            if not payload.confirm_external_processing:
                raise ValidationAppError(
                    "切换到自定义服务需 confirm_external_processing=true。"
                )
            if not target_config_id:
                raise ValidationAppError("尚未指定可用的自定义模型配置。")
            config = db.get(ModelConfig, target_config_id)
            if config is None or config.last_test_status != "passed":
                # 未通过测试不得启用：422（配置存在但未就绪）
                raise ConflictError(
                    "CUSTOM_NOT_READY",
                    "请先通过连接测试，再启用自定义模型。",
                    {"config_id": target_config_id},
                )
            row.model_source = "custom"
        else:  # 切回默认平台
            row.model_source = "agentarts"

    db.add(
        ChangeRecord(
            goal_id=None,
            kind="settings_changed",
            summary=(
                f"工作区设置已更新，模型来源：{row.model_source}；"
                f"聊天留存：{row.store_conversation_history}"
            ),
            payload={
                "model_source": row.model_source,
                "store_conversation_history": row.store_conversation_history,
            },
        )
    )
    db.commit()  # 设置变更不提升 revision

    ready, simulated = _provider_status(cfg, row, db)
    return PublicSettings(
        model_source=row.model_source,
        custom_config_id=row.custom_config_id,
        store_conversation_history=row.store_conversation_history,
        default_provider_ready=ready,
        default_provider_simulated=simulated,
    ).model_dump()
