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

/** 版本冲突(409):页面据此提示刷新,并把过期的候选卡丢掉。 */
export function isRevisionConflict(e: unknown): boolean {
  return isApiError(e) && e.status === 409;
}

/** 把异常翻成一句能给用户看的话;不认识的情况退回 fallback。 */
export function describeError(e: unknown, fallback: string): string {
  if (!isApiError(e)) return fallback;
  switch (e.status) {
    case 0:
      return e.message || '连不上后端服务，请检查网络或服务是否启动。';
    case 401:
      return '登录状态已失效，请重新解锁。';
    case 409:
      return '数据已经更新，请确认最新内容后再试。';
    case 422:
      return e.message || '提交的内容不符合要求，请检查后重试。';
    case 429:
      return '操作有点频繁，等几秒再试。';
    case 502:
    case 503:
    case 504:
      return '服务暂时不可用，稍后重试。';
    default:
      break;
  }
  if (e.status >= 500) return '服务出错了，稍后重试。';
  return e.message || fallback;
}
