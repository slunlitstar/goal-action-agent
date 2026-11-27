import { useState } from 'react';
import type { PlanProposal } from '../api';
import { minutesLabel, monthDay, weekdayLabel } from '../api';
import { ProposalEditor } from './ProposalEditor';
import styles from './ProposalPreview.module.css';

/** 计划草案预览:展示 AI 生成的候选改动与容量结论,供确认、编辑重校验或放弃。 */
export function ProposalPreview({
  proposal,
  busy,
  onAccept,
  onReject,
  onEdited,
  acceptLabel = '确认并保存',
  onWithoutExperiences,
}: {
  proposal: PlanProposal;
  busy: boolean;
  onAccept: () => void;
  onReject?: () => void;
  onEdited?: (updated: PlanProposal) => void;
  acceptLabel?: string;
  onWithoutExperiences?: () => void;
}) {
  const [editing, setEditing] = useState(false);

  if (editing && onEdited) {
    return (
      <ProposalEditor
        proposal={proposal}
        onEdited={(updated) => {
          setEditing(false);
          onEdited(updated);
        }}
        onCancel={() => setEditing(false)}
      />
    );
  }

  const feasible = proposal.outcome === 'feasible' && proposal.can_accept;
  const unknownWorkload = proposal.capacity.conflicts.some((c) => c.code === 'WORKLOAD_UNKNOWN');
  const conflictMessages = new Set(proposal.capacity.conflicts.map((c) => c.message.trim()));
  const extraReasons = proposal.reasons.filter((r) => !conflictMessages.has(r.trim()));
  const heading = proposal.outcome === 'needs_clarification'
    ? '需要补充信息'
    : feasible ? '可以确认候选计划' : proposal.outcome === 'infeasible' ? '当前约束下不可行' : '候选未通过校验';

  return (
    <div className={styles.wrap}>
      <div className={`${styles.banner} ${feasible ? styles.ok : styles.bad}`}>
        <span className={styles.bannerTitle}>{heading}</span>
        <span className={styles.bannerSub}>
          {proposal.summary}
        </span>
      </div>

      <div className={styles.metrics}>
        <div className={styles.metric}>
          <span className={`num ${styles.metricNum}`}>{unknownWorkload ? '待核算' : proposal.capacity.required_remaining_minutes}</span>
          <span className={styles.metricLabel}>剩余任务</span>
        </div>
        <div className={styles.metric}>
          <span className={`num ${styles.metricNum}`}>{proposal.capacity.available_minutes}</span>
          <span className={styles.metricLabel}>可用预算</span>
        </div>
        <div className={styles.metric}>
          <span className={`num ${styles.metricNum} ${proposal.capacity.deficit_minutes > 0 ? styles.deficit : ''}`}>
            {unknownWorkload ? '待核算' : proposal.capacity.deficit_minutes}
          </span>
          <span className={styles.metricLabel}>缺口</span>
        </div>
      </div>
      <p className={styles.metricUnit}>单位:分钟</p>

      {proposal.capacity.conflicts.length > 0 && (
        <ul className={styles.reasons}>
          {proposal.capacity.conflicts.map((c, i) => <li key={`${c.code}-${i}`}>{c.message}</li>)}
        </ul>
      )}

      {extraReasons.length > 0 && (
        <ul className={styles.reasons}>
          {extraReasons.map((r, i) => (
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
        {(proposal.experience_references??[]).length>0&&<div>
          <p>本次参考的经验</p>
          {proposal.experience_references!.map(ref=><p key={ref.experience_id}>{ref.title}：{ref.application_reason}</p>)}
          {onWithoutExperiences&&<button className="btn btn-ghost" disabled={busy} onClick={onWithoutExperiences}>不参考经验，重新生成</button>}
        </div>}
        <button className="btn btn-primary btn-block" disabled={busy || !proposal.can_accept} onClick={onAccept}>
          {busy ? '保存中…' : acceptLabel}
        </button>
        {onEdited && (
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={() => setEditing(true)}>
            编辑后重新校验
          </button>
        )}
        {onReject && (
          <button className="btn btn-ghost btn-block" disabled={busy} onClick={onReject}>
            放弃
          </button>
        )}
      </div>
    </div>
  );
}
