import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { api, isApiError, type ApiEnvelope, type SessionState } from '../api';

interface AppState {
  session: SessionState | null;
  sessionLoading: boolean;
  revision: number;
  refreshKey: number;
  /** 统一跑一次 API 调用:成功时同步 revision,401 时跳解锁页。 */
  run: <T>(p: Promise<ApiEnvelope<T>>) => Promise<ApiEnvelope<T>>;
  /** 主动刷新会话(解锁/退出后调用)。 */
  refreshSession: () => Promise<void>;
  /** 让依赖数据的页面在写操作后重新拉取。 */
  poke: () => void;
}

const AppContext = createContext<AppState | null>(null);

export function AppProvider({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  const [session, setSession] = useState<SessionState | null>(null);
  const [sessionLoading, setSessionLoading] = useState(true);
  const [revision, setRevision] = useState(0);
  const [refreshKey, setRefreshKey] = useState(0);

  const refreshSession = useCallback(async () => {
    try {
      const res = await api.getSession();
      setSession(res.data);
      if (res.meta.revision != null) setRevision(res.meta.revision);
    } catch {
      setSession({ authenticated: false, authentication_required: true });
    } finally {
      setSessionLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshSession();
  }, [refreshSession]);

  const run = useCallback(
    async <T,>(p: Promise<ApiEnvelope<T>>): Promise<ApiEnvelope<T>> => {
      try {
        const res = await p;
        if (res.meta?.revision != null) setRevision(res.meta.revision);
        return res;
      } catch (e) {
        if (isApiError(e)) {
          if (e.isUnauthorized) {
            setSession({ authenticated: false, authentication_required: true });
            navigate('/unlock', { replace: true });
          } else if (e.isRevisionConflict) {
            // 版本过期:把依赖数据的视图拉一遍,页面提示用户重新确认。
            setRefreshKey((k) => k + 1);
          }
        }
        throw e;
      }
    },
    [navigate],
  );

  const poke = useCallback(() => setRefreshKey((k) => k + 1), []);

  const value = useMemo<AppState>(
    () => ({ session, sessionLoading, revision, refreshKey, run, refreshSession, poke }),
    [session, sessionLoading, revision, refreshKey, run, refreshSession, poke],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppState {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp 必须在 AppProvider 内使用');
  return ctx;
}
