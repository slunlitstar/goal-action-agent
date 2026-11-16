"""统一错误模型与全局异常处理。

失败响应结构：{"error": {"code", "message", "details"?}, "meta": {...}}
HTTP 状态码语义（见 03 后端规则）：
401 未解锁 / 404 不存在 / 409 冲突 / 422 不合法 / 429 限流 /
502 外部失败 / 503 未配置 / 504 超时。
错误响应不回传密钥、供应商鉴权头或私密提示词。
"""
from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse

from app.core.jsonutil import json_dumps
from .meta import build_meta


class _DateTimeJSONResponse(JSONResponse):
    """支持 date/datetime 的 JSON 响应。"""

    def render(self, content) -> bytes:
        return json_dumps(
            content,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
        ).encode("utf-8")


class AppError(Exception):
    """业务异常基类。"""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 400,
        details: dict | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details or {}


class UnauthorizedError(AppError):
    def __init__(self, message: str = "请先解锁工作区。", details: dict | None = None) -> None:
        super().__init__("UNAUTHORIZED", message, 401, details)


class NotFoundError(AppError):
    def __init__(self, message: str = "资源不存在。", details: dict | None = None) -> None:
        super().__init__("NOT_FOUND", message, 404, details)


class ConflictError(AppError):
    """409 业务冲突，code 由调用方给出，如 BUDGET_CONFLICT、REVISION_CONFLICT。"""

    def __init__(self, code: str, message: str, details: dict | None = None) -> None:
        super().__init__(code, message, 409, details)


class ValidationAppError(AppError):
    def __init__(self, message: str = "输入或候选不合法。", details: dict | None = None) -> None:
        super().__init__("VALIDATION_ERROR", message, 422, details)


class ExternalFailureError(AppError):
    def __init__(self, message: str = "外部模型服务失败。", details: dict | None = None) -> None:
        super().__init__("EXTERNAL_FAILURE", message, 502, details)


class NotConfiguredError(AppError):
    def __init__(self, message: str = "模型服务尚未配置。", details: dict | None = None) -> None:
        super().__init__("NOT_CONFIGURED", message, 503, details)


class TimeoutAppError(AppError):
    def __init__(self, message: str = "外部模型服务超时。", details: dict | None = None) -> None:
        super().__init__("TIMEOUT", message, 504, details)


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def _handle_app_error(_: Request, exc: AppError) -> JSONResponse:
        error_body: dict = {"code": exc.code, "message": exc.message}
        if exc.details:
            error_body["details"] = exc.details
        # 异常路径下无法安全读取业务 revision，按 0 返回，不影响错误语义
        return _DateTimeJSONResponse(
            status_code=exc.status_code,
            content={
                "error": error_body,
                "meta": build_meta(revision=0, provider="none"),
            },
        )

    @app.exception_handler(RequestValidationError)
    async def _handle_request_validation(_: Request, exc: RequestValidationError) -> JSONResponse:
        # 仅给出字段级错误摘要，不回显可能含敏感信息的原始输入
        field_errors = [
            {
                "field": ".".join(str(p) for p in err.get("loc", []) if p != "body"),
                "message": err.get("msg", ""),
            }
            for err in exc.errors()
        ]
        return _DateTimeJSONResponse(
            status_code=422,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "请求字段不合法。",
                    "details": {"fields": field_errors},
                },
                "meta": build_meta(revision=0, provider="none"),
            },
        )
