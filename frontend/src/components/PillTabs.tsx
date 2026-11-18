import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

import styles from './PillTabs.module.css';

export type PillOption<T extends string = string> = { label: string; value: T };

/**
 * 药丸分段选择器:选中态是一颗会滑动的实心药丸(和底部导航同一套动效),
 * 而不是「选中项自己换形状」。antd Segmented 的选中块圆角跟轨道对不上,
 * 所以这里自己画,形状永远一致。
 */
export function PillTabs<T extends string>({
  options,
  value,
  onChange,
  block = false,
  ariaLabel,
  className,
}: {
  options: readonly PillOption<T>[];
  value: T;
  onChange: (next: T) => void;
  block?: boolean;
  ariaLabel?: string;
  /** 追加到轨道上的类名,用于换底色/去掉内边距等局部调整。 */
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);

  const measure = useCallback(() => {
    const wrap = wrapRef.current;
    const el = itemRefs.current[value];
    if (!wrap || !el) return;
    const a = wrap.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    setBox({ x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height });
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length, block]);

  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div
      ref={wrapRef}
      className={`${styles.tabs} ${block ? styles.block : ''} ${className ?? ''}`}
      role="tablist"
      aria-label={ariaLabel}
    >
      <span
        className={styles.slider}
        aria-hidden="true"
        style={
          box
            ? {
                transform: `translate3d(${box.x}px, ${box.y}px, 0)`,
                width: box.w,
                height: box.h,
                opacity: 1,
              }
            : { opacity: 0 }
        }
      />
      {options.map((option) => (
        <button
          key={option.value}
          ref={(el) => {
            itemRefs.current[option.value] = el;
          }}
          type="button"
          role="tab"
          aria-selected={option.value === value}
          className={`${styles.item} ${option.value === value ? styles.active : ''}`}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
