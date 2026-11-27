"""自定义模型 Base URL 的安全校验。

覆盖（见 03 文档第 7 节）：
- 仅 HTTPS、443、公网主机，拒绝 URL 内凭据/query/fragment；
- Base URL 以版本前缀结尾（如 /v1），后端只拼一次 /chat/completions；
- 阻断 localhost、私网/回环/链路本地/保留/组播 IP 与云元数据主机；
- 解析全部 A/AAAA 地址，任一非公网即拒绝（防 DNS 重绑定的第一步）。

实际出站连接由 CustomChatAdapter 使用这里解析出的已校验 IP，
避免“只校验字符串、HTTP 库重新解析”的 TOCTOU 问题。
"""
from __future__ import annotations

import ipaddress
import socket
from urllib.parse import urlsplit

from app.core.errors import ExternalFailureError, ValidationAppError

# 明确阻断的主机名（云元数据/本地主机名等）
_BLOCKED_HOSTNAMES = {
    "localhost",
    "metadata.google.internal",
    "metadata",
}


def is_public_ip(ip_str: str) -> bool:
    """判断 IP 是否为公网可路由地址。"""
    ip = ipaddress.ip_address(ip_str)
    return not (
        ip.is_loopback
        or ip.is_private
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def parse_base_url(raw: str) -> tuple[str, str]:
    """校验 Base URL 字符串，返回 (host, path)。"""
    parts = urlsplit(raw.strip())
    if parts.scheme != "https":
        raise ValidationAppError("仅支持 HTTPS Base URL。")
    if parts.username or parts.password:
        raise ValidationAppError("URL 中不得包含凭据。")
    if parts.query or parts.fragment:
        raise ValidationAppError("URL 中不得包含 query 或 fragment。")
    if parts.port is not None and parts.port != 443:
        raise ValidationAppError("仅支持 443 端口。")

    host = parts.hostname
    if not host:
        raise ValidationAppError("缺少主机名。")
    lowered = host.lower()
    if lowered in _BLOCKED_HOSTNAMES or lowered.endswith((".local", ".internal")):
        raise ValidationAppError("不允许使用本地或元数据主机名。")

    # 路径必须以版本前缀结尾，如 /v1
    path = parts.path
    segments = [s for s in path.split("/") if s]
    if not segments:
        raise ValidationAppError("Base URL 需以版本前缀结尾，如 /v1。")
    last = segments[-1]
    if not (last.startswith("v") and last[1:].isdigit()):
        raise ValidationAppError("Base URL 需以版本前缀结尾，如 /v1。")

    # 若主机是 IP 字面量，立即校验公网性
    try:
        ipaddress.ip_address(host)
    except ValueError:
        pass
    else:
        if not is_public_ip(host):
            raise ValidationAppError("不允许使用私网/回环 IP 地址。")

    return host, path


def resolve_ips(
    host: str,
    resolver=socket.getaddrinfo,
) -> list[str]:
    """解析主机全部 A/AAAA 地址，要求全部公网，返回去重后的 IP。"""
    try:
        infos = resolver(host, 443, type=socket.SOCK_STREAM)
    except socket.gaierror as exc:
        raise ExternalFailureError(
            "无法解析自定义模型主机名。"
        ) from exc

    ips = sorted({info[4][0] for info in infos})
    if not ips:
        raise ExternalFailureError("主机未解析出任何地址。")
    for ip in ips:
        if not is_public_ip(ip):
            raise ValidationAppError(
                f"主机解析到非公网地址：{ip}。",
                {"host": host, "ip": ip},
            )
    return ips
