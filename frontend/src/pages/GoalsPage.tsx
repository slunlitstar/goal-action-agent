import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Spin } from 'antd';
import { PlusOutlined, RightOutlined } from '@ant-design/icons';
import { api, monthDay, type Goal } from '../api';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge } from '../components/widgets';
import { PillTabs } from '../components/PillTabs';
import { EmptyIllustration } from '../components/Illustrations';
import { CalendarPanel } from '../components/CalendarPanel';
import styles from './GoalsPage.module.css';

function GoalCard({ goal }: { goal: Goal }) {
  return (
    <Link viewTransition to={`/goals/${goal.id}`} className={`${styles.goalCard} card pressable`}>
      <div className={styles.goalHead}>
        <span className={`chip ${goal.status === 'active' ? styles.activeChip : styles.draftChip}`}>
          {goal.status === 'active' ? '进行中' : '草稿'}
        </span>
        <RightOutlined className={styles.chevron} />
      </div>
      <h3 className={styles.goalTitle}>{goal.title}</h3>
      {goal.description && <p className={styles.goalDesc}>{goal.description}</p>}
      <p className={styles.goalMeta}>截止 {monthDay(goal.deadline)}</p>
    </Link>
  );
}

export function GoalsPage() {
  const { data: dash, loading, error, reload } = useResource(() => api.getDashboard(), []);
  const [view, setView] = useState<'list' | 'calendar'>('list');

  const goals = dash?.goals ?? [];
  const activeGoal = goals.find((g) => g.status === 'active') ?? goals[0];

  return (
    <div className="screen">
      <PageHeader
        title="目标"
        sub={activeGoal ? '把大目标拆成每天的小步' : '先定一个方向'}
        right={dash?.default_provider_simulated ? <SimulatedBadge /> : undefined}
      />

      <div className={styles.toolbar}>
        <PillTabs
          block
          ariaLabel="视图切换"
          options={[
            { label: '列表', value: 'list' },
            { label: '日历', value: 'calendar' },
          ]}
          value={view}
          onChange={(v) => setView(v)}
        />
        <Link viewTransition to="/goals/new" className={`btn btn-primary ${styles.newBtn}`}>
          <PlusOutlined /> 新建
        </Link>
      </div>

      {loading && (
        <div className="center-spin">
          <Spin />
        </div>
      )}

      {!loading && error && (
        <div className="empty-box">
          <p>{error}</p>
          <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={reload}>
            重试
          </button>
        </div>
      )}

      {!loading && !error && view === 'list' && (
        <div className="list-gap">
          {goals.length === 0 ? (
            <div className="empty-box">
              <div className="ill">
                <EmptyIllustration kind="goal" />
              </div>
              <p>还没有目标,从一个小目标开始吧。</p>
              <Link viewTransition to="/goals/new" className="btn btn-primary" style={{ marginTop: 12 }}>
                <PlusOutlined /> 创建目标
              </Link>
            </div>
          ) : (
            goals.map((g) => <GoalCard key={g.id} goal={g} />)
          )}
        </div>
      )}

      {!loading && !error && view === 'calendar' &&
        (activeGoal && dash ? (
          <CalendarPanel goalId={activeGoal.id} today={dash.today} />
        ) : (
          <div className="empty-box">
            <div className="ill">
              <EmptyIllustration kind="calendar" />
            </div>
            <p>创建目标后即可查看排期日历。</p>
          </div>
        ))}
    </div>
  );
}
