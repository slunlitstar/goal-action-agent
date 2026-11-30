import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Spin } from 'antd';
import { RightOutlined, PlusOutlined } from '@ant-design/icons';
import { api, minutesLabel, monthDay, weekdayLabel, type Task } from '../api';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge, StatusChip } from '../components/widgets';
import { EmptyIllustration, HeroIllustration } from '../components/Illustrations';
import { FeedbackModal } from '../components/FeedbackModal';
import styles from './HomePage.module.css';

export function HomePage() {
  const { data: dash, loading, error, reload } = useResource(() => api.getDashboard(), []);
  const [feedbackTask, setFeedbackTask] = useState<Task | null>(null);

  const activeGoal = dash?.goals.find((g) => g.status === 'active') ?? dash?.goals[0];

  return (
    <div className="screen">
      <PageHeader
        title="你好呀"
        sub={dash ? `${monthDay(dash.today)} · ${weekdayLabel(dash.today)}` : undefined}
        right={dash?.default_provider_simulated ? <SimulatedBadge /> : undefined}
      />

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

      {!loading && !error && dash && (
        <>
          <section className={`${styles.hero} card`}>
            <div className={styles.heroIll}>
              <HeroIllustration />
            </div>
            {activeGoal ? (
              <div className={styles.heroText}>
                <span className={styles.heroKicker}>当前目标</span>
                <h2 className={styles.heroTitle}>{activeGoal.title}</h2>
                <p className={styles.heroMeta}>
                  截止 {monthDay(activeGoal.deadline)} ·{' '}
                  {activeGoal.status === 'draft' ? '草稿,待生成计划' : '进行中'}
                </p>
                <Link viewTransition to={`/goals/${activeGoal.id}`} className={styles.heroLink}>
                  查看详情 <RightOutlined />
                </Link>
              </div>
            ) : (
              <div className={styles.heroText}>
                <span className={styles.heroKicker}>还没有目标</span>
                <h2 className={styles.heroTitle}>定一个小目标</h2>
                <p className={styles.heroMeta}>告诉我你想完成什么,我帮你拆成每天一颗药丸。</p>
                <Link viewTransition to="/goals/new" className={`btn btn-primary ${styles.heroBtn}`}>
                  <PlusOutlined /> 创建目标
                </Link>
              </div>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHead}>
              <h2 className="section-title">今日任务</h2>
              <span className={styles.count}>{dash.today_tasks.length} 项</span>
            </div>

            {dash.today_tasks.length === 0 ? (
              <div className="empty-box">
                <div className="ill">
                  <EmptyIllustration kind="task" />
                </div>
                <p>今天没有安排任务,好好休息一下吧。</p>
              </div>
            ) : (
              <div className="list-gap">
                {dash.today_tasks.map((t) => (
                  <button
                    key={t.id}
                    className={`${styles.task} card pressable`}
                    onClick={() => setFeedbackTask(t)}
                  >
                    <StatusChip status={t.execution_status} />
                    <div className={styles.taskBody}>
                      <span className={styles.taskTitle}>{t.title}</span>
                      <span className={styles.taskMeta}>
                        预估 {minutesLabel(t.estimated_minutes)}
                        {t.execution_status === 'partial' ? ` · 剩 ${minutesLabel(t.remaining_minutes)}` : ''}
                      </span>
                    </div>
                    <RightOutlined className={styles.chevron} />
                  </button>
                ))}
              </div>
            )}
          </section>

          <section className={styles.section}>
            <Link viewTransition to="/experiences" className={`${styles.expEntry} card pressable`}>
              <div className={styles.expEntryBody}>
                <span className={styles.expEntryTitle}>经验库</span>
                <span className={styles.expEntryHint}>沉淀做事的体会，下次规划时参考</span>
              </div>
              <RightOutlined className={styles.chevron} />
            </Link>
          </section>

          {dash.pending_proposals.length > 0 && (
            <section className={styles.section}>
              <h2 className="section-title">待确认</h2>
              <div className="list-gap">
                {dash.pending_proposals.map((p) => (
                  <Link viewTransition key={p.id} to={`/goals/${p.goal_id}/plan?proposal=${p.id}`} className={`${styles.proposal} card pressable`}>
                    <span className={`chip ${p.can_accept ? styles.okChip : styles.badChip}`}>
                      {p.kind === 'initial' ? '初始计划' : '调整方案'}
                    </span>
                    <div className={styles.proposalBody}>
                      <span className={styles.proposalText}>{p.summary}</span>
                      <span className={styles.proposalHint}>点击预览并确认 →</span>
                    </div>
                  </Link>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      <FeedbackModal
        task={feedbackTask}
        open={feedbackTask != null}
        onClose={() => setFeedbackTask(null)}
        onSaved={reload}
      />
    </div>
  );
}
