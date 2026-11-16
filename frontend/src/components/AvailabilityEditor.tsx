import { useEffect, useState } from 'react';
import { App as AntApp, Modal } from 'antd';
import { api, isApiError, monthDay, weekdayLabel, type DayBudget } from '../api';
import { useApp } from '../store/AppContext';
import styles from './AvailabilityEditor.module.css';

/** 每日可用时间编辑弹窗:逐日修改分钟数,一次保存(带 revision 校验)。 */
export function AvailabilityEditor({
  days,
  open,
  onClose,
  onSaved,
}: {
  days: DayBudget[];
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { run, revision } = useApp();
  const { message } = AntApp.useApp();
  const [rows, setRows] = useState<DayBudget[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setRows(days.map((d) => ({ ...d })));
  }, [open, days]);

  function setMinutes(date: string, val: string) {
    const n = Math.max(0, Math.min(1440, Number(val) || 0));
    setRows((rs) => rs.map((r) => (r.date === date ? { ...r, available_minutes: n } : r)));
  }

  async function save() {
    setBusy(true);
    try {
      await run(api.patchAvailability({ base_revision: revision, days: rows }));
      message.success('可用时间已保存');
      onSaved();
      onClose();
    } catch (e) {
      message.error(isApiError(e) ? e.message : '保存失败,请重试。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onCancel={onClose} title="每日可用时间" footer={null} centered>
      <div className={styles.body}>
        <p className="field-hint">每天能投入多少分钟,单位分钟(0–1440)。改动后可用「调整计划」重新排期。</p>
        <ul className={styles.list}>
          {rows.map((r) => (
            <li key={r.date} className={styles.row}>
              <div className={styles.date}>
                <span className={styles.day}>{monthDay(r.date)}</span>
                <span className={styles.week}>{weekdayLabel(r.date)}</span>
              </div>
              <input
                className="input"
                style={{ width: 120 }}
                type="number"
                min={0}
                max={1440}
                inputMode="numeric"
                value={r.available_minutes}
                onChange={(e) => setMinutes(r.date, e.target.value)}
                aria-label={`${monthDay(r.date)} 可用分钟`}
              />
              <span className={styles.unit}>分钟</span>
            </li>
          ))}
        </ul>
        <button className="btn btn-primary btn-block" disabled={busy} onClick={save}>
          {busy ? '保存中…' : '保存'}
        </button>
      </div>
    </Modal>
  );
}
