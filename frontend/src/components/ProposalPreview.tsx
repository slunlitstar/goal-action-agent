import type { PlanProposal } from '../api';
import { minutesLabel, monthDay, weekdayLabel } from '../api';
import styles from './ProposalPreview.module.css';

/** 计划草案预览:展示 AI 生成的候选改动与容量结论,供确认或放弃。 */
export function ProposalPreview({
  proposal,
  busy,
  onAccept,
  onReject,
  acceptLabel = '确认并保存',
}: {
  proposal: PlanProposal;
  busy: boolean;
  onAccept: () => void;
  onReject?: () => void;
  acceptLabel?: string;
}) {
  const feasible = proposal.outcome === 'feasible';

  return (
    <div className={styles.wrap}>
      <div className={`${styles.banner} ${feasible ? styles.ok : styles.bad}`}>
        <span className={styles.bannerTitle}>{feasible ? '容量充足,可以确认' : '容量不足,需要调整'}</span>
        <span className={styles.bannerSub}>
          {proposal.summary}
        </span>
      </div>

      <div className={styles.metrics}>
        <div className={styles.metric}>
          <span className={`num ${styles.metricNum}`}>{proposal.capacity.required_remaining_minutes}</span>
          <span className={styles.metricLabel}>剩余任务(分钟)</span>
        </div>
        <div className={styles.metric}>
          <span className={`num ${styles.metricNum}`}>{proposal.capacity.available_minutes}</span>
          <span className={styles.metricLabel}>可用预算(分钟)</span>
        </div>
        <div className={styles.metric}>
          <span className={`num ${styles.metricNum} ${proposal.capacity.deficit_minutes > 0 ? styles.deficit : ''}`}>
            {proposal.capacity.deficit_minutes}
          </span>
          <span className={styles.metricLabel}>缺口(分钟)</span>
        </div>
      </div>

      {proposal.reasons.length > 0 && (
        <ul className={styles.reasons}>
          {proposal.reasons.map((r, i) => (
            <li key={i}>{r}</li>
          ))}
        </ul>
      )}

      {proposal.changes.length > 0 && (
        <div className={styles.changes}>
          <h3 className="section-title">变更明细</h3>
          <ul className={styles.changeList}>
            {proposal.changes.map((c) => (
              <li key={`${c.operation}-${c.task_id}`} className={styles.changeItem}>
                <span className={`chip ${c.operation === 'create' ? styles.createChip : styles.updateChip}`}>
                  {c.operation === 'create' ? '新增' : '调整'}
                </span>
                <div className={styles.changeBody}>
                  <span className={styles.changeTitle}>{c.after.title}</span>
                  <span className={styles.changeMeta}>
                    {c.operation === 'create' ? (
                      <>
                        {c.after.scheduled_date
                          ? `${monthDay(c.after.scheduled_date)} · ${weekdayLabel(c.after.scheduled_date)} · ${minutesLabel(c.after.estimated_minutes)}`
                          : `未排期 · ${minutesLabel(c.after.estimated_minutes)}`}
                      </>
                    ) : (
                      <>
                        {c.before?.scheduled_date
                          ? monthDay(c.before.scheduled_date)
                          : '未排期'}
                        {' → '}
                        {c.after.scheduled_date ? monthDay(c.after.scheduled_date) : '未排期'}
                        {c.reason ? ` · ${c.reason}` : ''}
                      </>
                    )}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.actions}>
        <button className="btn btn-primary btn-block" disabled={busy || !proposal.can_accept} onClick={onAccept}>
          {busy ? '保存中…' : acceptLabel}
        </button>
        {onReject && (
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={onReject}>
            放弃
          </button>
        )}
      </div>
    </div>
  );
}
