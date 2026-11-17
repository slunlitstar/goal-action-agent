import { Navigate, Outlet } from 'react-router-dom';
import { useApp } from '../store/AppContext';
import { BottomNav } from './BottomNav';
import styles from './AppShell.module.css';

/** 受保护布局:未解锁时跳解锁页;其余页面共用底部导航与居中容器。 */
export function AppShell() {
  const { session, sessionLoading } = useApp();

  if (sessionLoading) {
    return (
      <div className={styles.splash}>
        <div className={styles.capsule} aria-hidden="true" />
        <p className={styles.splashText}>加载中…</p>
      </div>
    );
  }

  if (!session?.authenticated) {
    return <Navigate to="/unlock" replace />;
  }

  return (
    <div className={styles.shell}>
      <main className={styles.main}>
        <Outlet />
      </main>
      <BottomNav />
    </div>
  );
}
