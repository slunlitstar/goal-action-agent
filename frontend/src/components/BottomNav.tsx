import { NavLink } from 'react-router-dom';
import { HomeOutlined, FlagOutlined, MessageOutlined, SettingOutlined } from '@ant-design/icons';
import styles from './BottomNav.module.css';

const TABS = [
  { to: '/', label: '首页', icon: <HomeOutlined /> },
  { to: '/goals', label: '目标', icon: <FlagOutlined /> },
  { to: '/chat', label: '交流', icon: <MessageOutlined /> },
  { to: '/settings', label: '设置', icon: <SettingOutlined /> },
];

export function BottomNav() {
  return (
    <nav className={styles.nav} aria-label="主导航">
      {TABS.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.to === '/'}
          viewTransition
          className={({ isActive }) => `${styles.item} ${isActive ? styles.active : ''}`}
        >
          <span className={styles.icon}>{t.icon}</span>
          <span className={styles.label}>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
