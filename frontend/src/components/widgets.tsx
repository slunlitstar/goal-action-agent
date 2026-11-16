import type { ReactNode } from 'react';
import type { ExecutionStatus } from '../api';
import styles from './widgets.module.css';

const STATUS_META: Record<ExecutionStatus, { label: string; cls: string }> = {
  todo: { label: '待开始', cls: 'sky' },
  done: { label: '已完成', cls: 'mint' },
  partial: { label: '部分完成', cls: 'peach' },
  blocked: { label: '受阻', cls: 'rose' },
  unknown: { label: '待确认', cls: 'lilac' },
};

export function StatusChip({ status }: { status: ExecutionStatus }) {
  const m = STATUS_META[status];
  return <span className={`chip ${styles[m.cls]}`}>{m.label}</span>;
}

export function SimulatedBadge() {
  return (
    <span className={`chip ${styles.badge}`} title="当前连接的是模拟后端,数据不会真正保存">
      <span className={styles.dot} aria-hidden="true" />
      模拟模式
    </span>
  );
}

export function PageHeader({
  title,
  sub,
  right,
}: {
  title: ReactNode;
  sub?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className={styles.header}>
      <div className={styles.headerText}>
        <h1 className={styles.title}>{title}</h1>
        {sub ? <p className={styles.sub}>{sub}</p> : null}
      </div>
      {right ? <div className={styles.headerRight}>{right}</div> : null}
    </header>
  );
}
