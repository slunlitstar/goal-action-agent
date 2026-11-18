import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, Input } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import {
  api,
  getBackendMode,
  isApiError,
  MOCK_PASSWORD_HINT,
  setBackendMode,
  type BackendMode,
} from '../api';
import { useApp } from '../store/AppContext';
import { PillLogo } from '../components/Illustrations';
import { PillTabs, type PillOption } from '../components/PillTabs';
import { playPillTransition } from '../lib/pillTransition';
import styles from './UnlockPage.module.css';

const MODE_OPTIONS: PillOption<BackendMode>[] = [
  { label: '模拟模式', value: 'mock' },
  { label: '真实连接', value: 'real' },
];

export function UnlockPage() {
  const navigate = useNavigate();
  const { run, refreshSession } = useApp();
  const { message } = AntApp.useApp();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [mode, setMode] = useState<BackendMode>(getBackendMode);
  const [switching, setSwitching] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const logoRef = useRef<HTMLDivElement>(null);

  // 上次选了「真实连接」的话,进来先探一下后端在不在,不在就直说。
  useEffect(() => {
    if (mode !== 'real') return;
    let alive = true;
    void (async () => {
      try {
        await api.getSession();
      } catch {
        if (alive) setNotice('连不上后端，先启动 8000 端口的服务。');
      }
    })();
    return () => {
      alive = false;
    };
    // 只在进页面时探一次;切换模式的探测由 onModeChange 负责
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function onModeChange(next: BackendMode) {
    if (next === mode || switching) return;
    setBackendMode(next);
    setMode(next);
    setPassword('');
    setNotice(null);
    setSwitching(true);
    try {
      // 探一下新后端能不能通:真实模式下后端没起时这里会抛。
      await api.getSession();
    } catch {
      setNotice(
        next === 'real'
          ? '连不上后端，先启动 8000 端口的服务再切换。'
          : '切换模拟模式时出了点问题，刷新页面试试。',
      );
    } finally {
      await refreshSession();
      setSwitching(false);
    }
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    setNotice(null);
    try {
      await run(api.createSession(password));
      await refreshSession();
      const logo = logoRef.current;
      if (logo) {
        // 药丸放大旋转铺满屏幕，再从中间打开露出首页。
        playPillTransition(logo, () => navigate('/', { replace: true }));
      } else {
        navigate('/', { replace: true });
      }
    } catch (err) {
      message.error(isApiError(err) ? err.message : '解锁失败,请重试。');
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.blobA} aria-hidden="true" />
      <div className={styles.blobB} aria-hidden="true" />

      <div className={styles.modeDock}>
        <div className={styles.dockSurface}>
          <PillTabs
            options={MODE_OPTIONS}
            value={mode}
            onChange={onModeChange}
            ariaLabel="连接方式"
            className={styles.dockTabs}
          />
        </div>
        {notice && (
          <p className={styles.notice} role="status">
            {notice}
          </p>
        )}
      </div>

      <div className={styles.card}>
        <div className={styles.logo}>
          <span className={styles.logoPill} ref={logoRef}>
            <PillLogo size={72} />
          </span>
        </div>
        <p className={styles.slogan}>好多任务，药丸啦</p>

        <form onSubmit={onSubmit} className={styles.form}>
          <label htmlFor="unlock-password" className="visually-hidden">
            解锁口令
          </label>
          <Input.Password
            id="unlock-password"
            size="large"
            prefix={<LockOutlined style={{ color: 'var(--pink)' }} />}
            placeholder="输入解锁口令"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            disabled={switching}
          />
          <button
            className="btn btn-primary btn-block"
            type="submit"
            disabled={submitting || switching || !password}
          >
            {submitting ? '解锁中…' : '进入'}
          </button>
        </form>

        {mode === 'mock' ? (
          <p className={styles.hint}>
            模拟模式 · 演示口令 <span className="num">{MOCK_PASSWORD_HINT}</span>
          </p>
        ) : (
          <p className={styles.hint}>真实连接 · 口令由后端校验（localhost:8000）</p>
        )}
      </div>
    </div>
  );
}
