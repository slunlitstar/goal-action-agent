import type { ErrorBody } from './types';

/**
 * 后端业务错误。http 客户端会把非 2xx 的 { error, meta } 包体转成这个异常,
 * mock 后端也会抛出同构的异常,页面据此统一处理(401 -> 解锁页,409 -> 刷新重试)。
 */
export class ApiError extends Error {
  readonly code: string;
  readonly status: number;
  readonly details?: Record<string, unknown>;

  constructor(status: number, body: ErrorBody) {
    super(body.message);
    this.name = 'ApiError';
    this.code = body.code;
    this.status = status;
    this.details = body.details;
  }

  get isUnauthorized(): boolean {
    return this.status === 401;
  }

  get isRevisionConflict(): boolean {
    return this.status === 409;
  }
}

export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError;
}
