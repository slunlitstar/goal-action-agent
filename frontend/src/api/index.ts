import type { Backend } from './contract';
import { MockBackend, MOCK_PASSWORD_HINT } from './mock';
import { HttpBackend } from './http';

// 后端未就绪时默认跑 mock;把 VITE_USE_MOCK=false 切到真实后端(/api/v1)。
export const USE_MOCK = (import.meta.env.VITE_USE_MOCK ?? 'true') !== 'false';

export const api: Backend = USE_MOCK ? new MockBackend() : new HttpBackend();

export { MOCK_PASSWORD_HINT };
export * from './types';
export * from './errors';
export * from './format';
export type { Backend };
