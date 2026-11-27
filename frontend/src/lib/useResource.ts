import { useCallback, useEffect, useRef, useState, type DependencyList } from 'react';
import { useApp } from '../store/AppContext';
import type { ApiEnvelope } from '../api';

/**
 * 页面级数据加载钩子:统一 loading/error/reload 逻辑,
 * 写操作后由 context 的 poke() 触发 refreshKey 重新拉取,也可手动 reload。
 * `envelope` 保留原始信封,给需要读 meta / 附加字段(如聊天留存开关)的页面用。
 */
export function useResource<T>(load: () => Promise<ApiEnvelope<T>>, deps: DependencyList = []) {
  const { run, refreshKey } = useApp();
  const [data, setData] = useState<T | null>(null);
  const [envelope, setEnvelope] = useState<ApiEnvelope<T> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    run(loadRef.current())
      .then((res) => {
        if (alive) {
          setData(res.data);
          setEnvelope(res);
        }
      })
      .catch((e: unknown) => {
        if (alive) setError(e instanceof Error ? e.message : '加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
    // loadRef 始终指向最新 load,这里只按 refreshKey / tick / 调用方 deps 触发。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshKey, tick, ...deps]);

  const reload = useCallback(() => setTick((t) => t + 1), []);

  return { data, envelope, loading, error, reload };
}
