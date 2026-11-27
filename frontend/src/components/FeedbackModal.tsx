import { useEffect, useState } from 'react';
import { App as AntApp, Modal, Switch } from 'antd';
import { api, describeError, type ExecutionStatus, type Task } from '../api';
import { useApp } from '../store/AppContext';
import { PillTabs } from './PillTabs';
import styles from './FeedbackModal.module.css';

const STATUS_OPTIONS: { label: string; value: ExecutionStatus }[] = [
  { label: '已完成', value: 'done' },
  { label: '部分完成', value: 'partial' },
  { label: '受阻', value: 'blocked' },
  { label: '不确定', value: 'unknown' },
];

/** 任务反馈弹窗:记录任务的执行状态。partial 必须填剩余分钟数。 */
export function FeedbackModal({
  task,
  open,
  onClose,
  onSaved,
}: {
  task: Task | null;
  open: boolean;
  onClose: () => void;
  onSaved: (status: ExecutionStatus) => void;
}) {
  const { run, revision } = useApp();
  const { message } = AntApp.useApp();
  const [status, setStatus] = useState<ExecutionStatus>('done');
  const [remaining, setRemaining] = useState('');
  const [spent, setSpent] = useState('');
  const [note, setNote] = useState('');
  const [correction, setCorrection] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const hasPrevious = !!task && task.execution_status !== 'todo';

  useEffect(() => {
    if (open && task) {
      const previous = task.execution_status !== 'todo' ? task.execution_status : 'done';
      setStatus(previous);
      setRemaining(previous === 'partial' && task.remaining_minutes != null && task.remaining_minutes > 0 ? String(task.remaining_minutes) : '');
      setSpent('');
      setNote('');
      setCorrection(false);
      setSubmitting(false);
    }
  }, [open, task]);

  const remainingOk = status !== 'partial' || (remaining !== '' && Number(remaining) > 0);
  const canSubmit = !submitting && remainingOk;

  async function submit() {
    if (!task) return;
    setSubmitting(true);
    try {
      await run(
        api.saveFeedback(task.id, {
          base_revision: revision,
          execution_status: status,
          remaining_minutes: status === 'partial' ? Number(remaining) : status === 'done' ? 0 : null,
          spent_minutes: spent !== '' ? Number(spent) : null,
          note: note.trim() || undefined,
          is_correction: correction,
        }),
      );
      message.success('已记录');
      onSaved(status);
      onClose();
    } catch (e) {
      message.error(describeError(e, '保存失败,请重试。'));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal open={open} onCancel={onClose} title={task ? `「${task.title}」进展` : '任务反馈'} footer={null} centered>
      <div className={styles.body}>
        <div className="field">
          <span className="label">现在的状态</span>
          <PillTabs
            block
            ariaLabel="执行状态"
            options={STATUS_OPTIONS}
            value={status}
            onChange={(v) => setStatus(v)}
          />
        </div>

        {status === 'partial' && (
          <div className="field">
            <span className="label">还剩多少分钟</span>
            <input
              className="input"
              type="number"
              min={1}
              inputMode="numeric"
              placeholder="例如 15"
              value={remaining}
              onChange={(e) => setRemaining(e.target.value)}
            />
            {!remainingOk && <span className="field-error">「部分完成」需要填写大于 0 的剩余分钟数。</span>}
          </div>
        )}

        <div className="field">
          <span className="label">实际花了多少分钟(可选)</span>
          <input
            className="input"
            type="number"
            min={0}
            inputMode="numeric"
            placeholder="可留空"
            value={spent}
            onChange={(e) => setSpent(e.target.value)}
          />
        </div>

        <div className="field">
          <span className="label">备注(可选)</span>
          <textarea
            className="textarea"
            placeholder="补充一句进展或原因"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        {hasPrevious && (
          <label className={styles.correction}>
            <span>
              这是对上次反馈的更正
              <em>保存后会替换掉上一条记录，不会累加。</em>
            </span>
            <Switch checked={correction} onChange={setCorrection} />
          </label>
        )}

        <button className="btn btn-primary btn-block" disabled={!canSubmit} onClick={submit}>
          {submitting ? '保存中…' : '保存进展'}
        </button>
      </div>
    </Modal>
  );
}
