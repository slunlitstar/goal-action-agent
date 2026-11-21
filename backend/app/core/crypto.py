"""API Key 的 Fernet 加解密。

- 密钥从独立环境变量 APP_ENCRYPTION_KEY 派生（SHA-256 → 32 字节 Fernet key）；
- 生产环境缺密钥直接失败（503），开发环境用固定本机演示密钥，保证重启可解密；
- 密文存库，解密结果只用于本次外部请求，不写日志/前端/导出。
"""
from __future__ import annotations

import base64
import hashlib

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import Settings
from app.core.errors import NotConfiguredError

# 仅本机开发回退；生产必须显式注入 APP_ENCRYPTION_KEY
_DEV_FALLBACK_SECRET = "goal-action-agent-local-dev-only"


def _derive_fernet_key(raw: str) -> bytes:
    """把任意环境变量字符串派生为 Fernet 要求的 32 字节 base64 key。"""
    digest = hashlib.sha256(raw.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def _fernet(settings: Settings) -> Fernet:
    raw = settings.encryption_key
    if not raw:
        if settings.is_production:
            raise NotConfiguredError(
                "生产环境必须配置 APP_ENCRYPTION_KEY 才能保存模型密钥。"
            )
        raw = _DEV_FALLBACK_SECRET
    return Fernet(_derive_fernet_key(raw))


def encrypt_secret(settings: Settings, plaintext: str) -> str:
    """加密明文 Key，返回可存库的 token 字符串。"""
    return _fernet(settings).encrypt(plaintext.encode("utf-8")).decode("ascii")


def decrypt_secret(settings: Settings, token: str) -> str:
    """解密密文；密钥不匹配时报明确外部失败而非泄露细节。"""
    try:
        return _fernet(settings).decrypt(token.encode("ascii")).decode("utf-8")
    except InvalidToken as exc:
        raise NotConfiguredError(
            "无法解密已保存的模型 Key，请检查 APP_ENCRYPTION_KEY。"
        ) from exc
