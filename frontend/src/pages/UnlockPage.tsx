import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, Input } from 'antd';
import { LockOutlined } from '@ant-design/icons';
import { api, isApiError, MOCK_PASSWORD_HINT, USE_MOCK } from '../api';
import { useApp } from '../store/AppContext';
import { PillLogo } from '../components/Illustrations';
import styles from './UnlockPage.module.css';

export function UnlockPage() {
  const navigate = useNavigate();
  const { run, refreshSession } = useApp();
  const { message } = AntApp.useApp();
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!password) return;
    setSubmitting(true);
    try {
      await run(api.createSession(password));
      await refreshSession();
      message.success('已解锁');
      navigate('/', { replace: true });
    } catch (err) {
      if (isApiError(err)) {
        message.error(err.message);
      } else {
        message.error('解锁失败,请重试。');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <div className={styles.blobA} aria-hidden="true" />
      <div className={styles.blobB} aria-hidden="true" />

      <div className={styles.card}>
        <div className={styles.logo}>
          <PillLogo size={72} />
        </div>
        <h1 className={styles.brand}>目标行动</h1>
        <p className={styles.slogan}>好多任务，药丸啦</p>
        <p className={styles.tagline}>把目标拆成一粒粒胶囊，每天吞下一颗。</p>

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
          />
          <button className="btn btn-primary btn-block" type="submit" disabled={submitting || !password}>
            {submitting ? '解锁中…' : '进入'}
          </button>
        </form>

        {USE_MOCK ? (
          <p className={styles.hint}>
            模拟模式 · 演示口令 <span className="num">{MOCK_PASSWORD_HINT}</span>
          </p>
        ) : (
          <p className={styles.hint}>口令由后端校验,首次使用请联系管理员获取。</p>
        )}
      </div>
    </div>
  );
}
