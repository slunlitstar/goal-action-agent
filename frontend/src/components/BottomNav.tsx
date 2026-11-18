import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { HomeOutlined, FlagOutlined, MessageOutlined, SettingOutlined } from '@ant-design/icons';
import styles from './BottomNav.module.css';

const TABS = [
  { to: '/', label: '首页', icon: <HomeOutlined /> },
  { to: '/goals', label: '目标', icon: <FlagOutlined /> },
  { to: '/chat', label: '交流', icon: <MessageOutlined /> },
  { to: '/settings', label: '设置', icon: <SettingOutlined /> },
];

function activeIndex(pathname: string): number {
  if (pathname === '/') return 0;
  if (pathname.startsWith('/goals')) return 1;
  if (pathname.startsWith('/chat')) return 2;
  if (pathname.startsWith('/settings')) return 3;
  return -1;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function BottomNav() {
  const { pathname } = useLocation();
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Array<HTMLAnchorElement | null>>([]);
  const [box, setBox] = useState<Box | null>(null);
  const index = activeIndex(pathname);

  // 量出当前激活项在底栏里的位置，滑块据此平移。用 rect 相减，避开 padding / 缩放的歧义。
  const measure = () => {
    const nav = navRef.current;
    const el = index >= 0 ? itemRefs.current[index] : null;
    if (!nav || !el) return;
    const navRect = nav.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setBox({ x: r.left - navRect.left, y: r.top - navRect.top, w: r.width, h: r.height });
  };

  useLayoutEffect(measure, [pathname]);

  useEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const observer = new ResizeObserver(measure);
    observer.observe(nav);
    return () => observer.disconnect();
  });

  return (
    <nav ref={navRef} className={styles.nav} aria-label="主导航">
      <span
        className={styles.slider}
        aria-hidden="true"
        style={
          box
            ? { transform: `translate3d(${box.x}px, ${box.y}px, 0)`, width: box.w, height: box.h }
            : { opacity: 0 }
        }
      />
      {TABS.map((t, i) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.to === '/'}
          ref={(el) => {
            itemRefs.current[i] = el;
          }}
          className={({ isActive }) => `${styles.item} ${isActive ? styles.active : ''}`}
        >
          <span className={styles.icon}>{t.icon}</span>
          <span className={styles.label}>{t.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
