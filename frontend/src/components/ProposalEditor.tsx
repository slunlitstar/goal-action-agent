import { useState } from 'react';
import { App as AntApp } from 'antd';
import { api, describeError, type PlanProposal, type TaskDraft } from '../api';
import { useApp } from '../store/AppContext';
import styles from './ProposalEditor.module.css';

type DraftRow = TaskDraft & { key: string };

/** 编辑候选计划:改标题/时长/日期后提交,由后端重新校验容量。 */
export function ProposalEditor({
  proposal,
  onEdited,
  onCancel,
}: {
  proposal: PlanProposal;
  onEdited: (updated: PlanProposal) => void;
  onCancel: () => void;
}) {
  const { run, revision } = useApp();
  const { message } = AntApp.useApp();
  const [busy, setBusy] = useState(false);

  const isInitial = proposal.kind === 'initial';
  const [rows, setRows] = useState<DraftRow[]>(() =>
    proposal.changes
      .filter((c) => (isInitial ? c.operation === 'create' : c.operation === 'update'))
      .map((c) => ({
        key: `${c.operation}-${c.task_id}`,
        title: c.after.title,
        estimated_minutes: c.after.estimated_minutes,
        scheduled_date: c.after.scheduled_date,
        required: c.after.required,
        notes: c.after.notes,
      })),
  );
  const [adjustDates, setAdjustDates] = useState<Record<string, string>>(() => {
    const map: Record<string, string> = {};
    if (!isInitial) {
      proposal.changes
        .filter((c) => c.operation === 'update')
        .forEach((c) => {
          map[c.task_id] = c.after.scheduled_date ?? '';
        });
    }
    return map;
  });

  function patchRow(key: string, part: Partial<DraftRow>) {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...part } : r)));
  }

  async function submit() {
    setBusy(true);
    try {
      let res;
      if (isInitial) {
        const invalid = rows.find(
          (r) => !r.title.trim() || !Number.isFinite(r.estimated_minutes) || r.estimated_minutes < 1,
        );
        if (invalid) {
          message.warning('每一条任务都要有标题和至少 1 分钟的时长。');
          return;
        }
        res = await run(
          api.patchProposal(proposal.id, {
            base_revision: revision,
            initial_tasks: rows.map(({ key: _key, ...task }) => ({
              ...task,
              title: task.title.trim(),
              scheduled_date: task.scheduled_date || null,
              notes: task.notes || '',
            })),
          }),
        );
      } else {
        res = await run(
          api.patchProposal(proposal.id, {
            base_revision: revision,
            adjustments: Object.entries(adjustDates).map(([task_id, date]) => ({
              task_id,
              scheduled_date: date || null,
            })),
          }),
        );
      }
      message.success('已重新校验');
      onEdited(res.data);
    } catch (e) {
      message.error(describeError(e, '校验失败,请重试。'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.wrap}>
      <h3 className="section-title">{isInitial ? '编辑候选任务' : '调整排期'}</h3>
      <ul className={styles.list}>
        {(isInitial ? rows : []).map((r) => (
          <li key={r.key} className={styles.row}>
            <div className={styles.rowHead}>
              <input
                className={`input ${styles.titleInput}`}
                value={r.title}
                onChange={(e) => patchRow(r.key, { title: e.target.value })}
                aria-label="任务标题"
              />
              <button
                className={styles.removeBtn}
                onClick={() => setRows((list) => list.filter((x) => x.key !== r.key))}
                aria-label="删除这条"
              >
                ×
              </button>
            </div>
            <div className={styles.rowMeta}>
              <label className={styles.field}>
                <span>时长(分钟)</span>
                <input
                  className="input"
                  type="number"
                  min={1}
                  max={1440}
                  value={r.estimated_minutes}
                  onChange={(e) => patchRow(r.key, { estimated_minutes: Number(e.target.value) })}
                />
              </label>
              <label className={styles.field}>
                <span>安排日期</span>
                <input
                  className="input"
                  type="date"
                  value={r.scheduled_date ?? ''}
                  onChange={(e) => patchRow(r.key, { scheduled_date: e.target.value || null })}
                />
              </label>
            </div>
          </li>
        ))}

        {!isInitial &&
          proposal.changes
            .filter((c) => c.operation === 'update')
            .map((c) => (
              <li key={c.task_id} className={styles.row}>
                <div className={styles.rowHead}>
                  <span className={styles.lockTitle}>{c.after.title}</span>
                </div>
                <label className={styles.field}>
                  <span>安排日期</span>
                  <input
                    className="input"
                    type="date"
                    value={adjustDates[c.task_id] ?? ''}
                    onChange={(e) =>
                      setAdjustDates((m) => ({ ...m, [c.task_id]: e.target.value }))
                    }
                  />
                </label>
              </li>
            ))}
      </ul>

      {isInitial && (
        <button
          className="btn btn-ghost btn-block"
          onClick={() =>
            setRows((list) => [
              ...list,
              {
                key: `new-${Date.now()}`,
                title: '',
                estimated_minutes: 30,
                scheduled_date: list[list.length - 1]?.scheduled_date ?? null,
                required: true,
                notes: '',
              },
            ])
          }
        >
          + 加一条任务
        </button>
      )}

      <div className={styles.actions}>
        <button className="btn btn-primary btn-block" onClick={submit} disabled={busy}>
          {busy ? '校验中…' : '重新校验'}
        </button>
        <button className="btn btn-ghost btn-block" onClick={onCancel} disabled={busy}>
          返回预览
        </button>
      </div>
    </div>
  );
}
