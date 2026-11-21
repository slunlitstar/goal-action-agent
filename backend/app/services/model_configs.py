"""自定义模型配置服务：脱敏 CRUD 与连接测试。

规则（见 03 文档第 7 节、交接文档第 4 节）：
- 配置保存为未启用；Key 仅 Fernet 加密，读取只给 has_api_key/key_hint；
- 修改主机/模型/Key 使测试失效；正在启用的配置失效时切回默认平台；
- 删除正在启用的配置，事务切回默认；
- 连接测试只发合成文本，不提升 revision；配置管理本身不改变业务事实，不提升 revision。

resolve_ips 与 adapter 工厂在模块级引用，便于测试 monkeypatch（无真实网络）。
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.adapters.custom import CustomChatAdapter
from app.core.config import Settings, get_settings
from app.core.crypto import decrypt_secret, encrypt_secret
from app.core.errors import NotFoundError, ValidationAppError
from app.core.meta import server_now
from app.core.url_guard import parse_base_url, resolve_ips
from app.db.models import ModelConfig
from app.schemas.modelconfig import (
    ModelConfigInput,
    ModelConfigPatch,
)
from app.services import settings as settings_service
from app.services.serializers import _aware


def _key_hint(plaintext_key: str) -> str:
    """仅保存末尾短标识，不含真实 Key。"""
    tail = (
        plaintext_key[-4:]
        if len(plaintext_key) >= 4
        else plaintext_key
    )
    return f"已保存（尾号 {tail}）"


def config_to_dict(config: ModelConfig) -> dict:
    """ORM → 对外脱敏 dict。"""
    return {
        "id": config.id,
        "name": config.name,
        "base_url": config.base_url,
        "model": config.model,
        "has_api_key": config.encrypted_api_key is not None,
        "key_hint": config.key_hint,
        "last_test_status": config.last_test_status,
        "last_tested_at": (
            _aware(config.last_tested_at)
            if config.last_tested_at is not None
            else None
        ),
        "last_test_error": config.last_test_error,
        "created_at": _aware(config.created_at),
        "updated_at": _aware(config.updated_at),
    }


def list_configs(db: Session) -> list[dict]:
    rows = db.scalars(
        select(ModelConfig).order_by(ModelConfig.created_at)
    ).all()
    return [config_to_dict(r) for r in rows]


def build_custom_adapter(
    cfg: Settings, db: Session, config: ModelConfig
) -> CustomChatAdapter:
    """解密 Key、校验并解析 IP，构造可用的 CustomChatAdapter。"""
    if config.encrypted_api_key is None:
        raise ValidationAppError("该配置缺少 API Key。")
    api_key = decrypt_secret(cfg, config.encrypted_api_key)
    host, _path = parse_base_url(config.base_url)
    ips = resolve_ips(host)  # 测试中 monkeypatch 为固定公网 IP
    return CustomChatAdapter(
        base_url=config.base_url,
        model=config.model,
        api_key=api_key,
        verified_ips=ips,
    )


def create_config(
    cfg: Settings, db: Session, payload: ModelConfigInput
) -> dict:
    host, _path = parse_base_url(payload.base_url)
    # 解析全部地址并校验公网（测试 monkeypatch）
    resolve_ips(host)

    config = ModelConfig(
        id=str(uuid.uuid4()),
        name=payload.name,
        base_url=payload.base_url,
        model=payload.model,
        encrypted_api_key=encrypt_secret(cfg, payload.api_key),
        key_hint=_key_hint(payload.api_key),
        last_test_status="never",
    )
    db.add(config)
    db.commit()  # 未启用，不提升 revision
    return config_to_dict(config)


def _invalidate(config: ModelConfig) -> None:
    """关键参数变更后重置测试状态。"""
    config.last_test_status = "never"
    config.last_tested_at = None
    config.last_test_error = None


def update_config(
    cfg: Settings,
    db: Session,
    config_id: str,
    payload: ModelConfigPatch,
) -> dict:
    config = db.get(ModelConfig, config_id)
    if config is None:
        raise NotFoundError(
            "配置不存在。", {"config_id": config_id}
        )

    # 空字符串 Key 明确拒绝
    if payload.api_key == "":
        raise ValidationAppError("API Key 不能为空字符串；省略则保留原值。")

    critical_changed = False
    if payload.name is not None:
        config.name = payload.name
    if payload.base_url is not None:
        parse_base_url(payload.base_url)
        config.base_url = payload.base_url
        critical_changed = True
    if payload.model is not None:
        config.model = payload.model
        critical_changed = True
    if payload.api_key is not None:
        config.encrypted_api_key = encrypt_secret(cfg, payload.api_key)
        config.key_hint = _key_hint(payload.api_key)
        critical_changed = True

    if critical_changed:
        _invalidate(config)
        # 若正在启用，失效后切回默认平台
        app_settings = settings_service.ensure_app_settings(db)
        if (
            app_settings.model_source == "custom"
            and app_settings.custom_config_id == config.id
        ):
            settings_service.reset_to_default(db)

    db.commit()
    return config_to_dict(config)


def delete_config(db: Session, config_id: str) -> dict:
    config = db.get(ModelConfig, config_id)
    if config is None:
        raise NotFoundError(
            "配置不存在。", {"config_id": config_id}
        )

    # 正在启用则先切回默认
    app_settings = settings_service.ensure_app_settings(db)
    if app_settings.custom_config_id == config.id:
        settings_service.reset_to_default(db)

    db.delete(config)
    db.commit()
    # 返回更新后的设置（文档：删除配置返回 Settings）
    return settings_service.get_settings_detail(get_settings(), db)


async def test_config(
    cfg: Settings, db: Session, config_id: str
) -> dict:
    """发送合成文本测试，保存状态与错误，不提升 revision。"""
    config = db.get(ModelConfig, config_id)
    if config is None:
        raise NotFoundError(
            "配置不存在。", {"config_id": config_id}
        )

    adapter = build_custom_adapter(cfg, db, config)
    tested_at = server_now()
    try:
        _text, latency_ms = await adapter.chat_completion_text(
            "连接测试：请回复 OK。"
        )
        status = "passed"
        error = None
    except Exception as exc:  # 连接/解析类失败统一记录为 failed
        status = "failed"
        latency_ms = 0
        error = str(exc) or "连接测试失败。"
    finally:
        await adapter.aclose()

    config.last_test_status = status
    config.last_tested_at = tested_at
    config.last_test_error = error
    db.commit()

    return {
        "config_id": config.id,
        "status": status,
        "message": "连接测试通过。" if status == "passed" else (error or "连接测试失败。"),
        "latency_ms": latency_ms,
        "tested_at": tested_at,
    }
