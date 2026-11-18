import type { Backend } from './contract';
import { MockBackend, MOCK_PASSWORD_HINT } from './mock';
import { HttpBackend } from './http';

/** 运行时可切换的两种连接方式:内置 mock,或真实后端(/api/v1 代理到 :8000)。 */
export type BackendMode = 'mock' | 'real';

/** 构建期默认值:VITE_USE_MOCK=false 时默认连真实后端。 */
export const USE_MOCK = (import.meta.env.VITE_USE_MOCK ?? 'true') !== 'false';

const MODE_KEY = 'ict.backend-mode';

const mockBackend = new MockBackend();
const httpBackend = new HttpBackend();

function readSavedMode(): BackendMode | null {
  try {
    const saved = localStorage.getItem(MODE_KEY);
    return saved === 'mock' || saved === 'real' ? saved : null;
  } catch {
    return null;
  }
}

let mode: BackendMode = readSavedMode() ?? (USE_MOCK ? 'mock' : 'real');

/** 当前后端实例。用 let 导出,切换模式后所有 import 方看到的都是新实例。 */
export let api: Backend = mode === 'mock' ? mockBackend : httpBackend;

export function getBackendMode(): BackendMode {
  return mode;
}

/** 切换连接方式;选择会记住,下次打开沿用。 */
export function setBackendMode(next: BackendMode): void {
  mode = next;
  api = next === 'mock' ? mockBackend : httpBackend;
  try {
    localStorage.setItem(MODE_KEY, next);
  } catch {
    /* 隐身模式下写不进去也无所谓 */
  }
}

export { MOCK_PASSWORD_HINT };
export * from './types';
export * from './errors';
export * from './format';
export type { Backend };
