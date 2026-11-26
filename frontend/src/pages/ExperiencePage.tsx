import { useState } from 'react';
import { App as AntApp, Modal, Select, Spin, Switch } from 'antd';
import { PlusOutlined, RightOutlined, DeleteOutlined } from '@ant-design/icons';
import {
  api,
  describeError,
  monthDay,
  type Experience,
  type ObservationStatus,
} from '../api';
import { useApp } from '../store/AppContext';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge } from '../components/widgets';
import { PillTabs } from '../components/PillTabs';
import { EmptyIllustration } from '../components/Illustrations';
import styles from './ExperiencePage.module.css';

type Filter = 'all' | ObservationStatus;

const STATUS_LABEL: Record<ObservationStatus, string> = {
  pending: '待观察',
  observed: '已观察',
};

/** 经验卡：展示来源、观察状态与已核实事实。 */
function ExperienceCard({ exp, onOpen }: { exp: Experience; onOpen: (e: Experience) => void }) {
  return (
    <button className={`${styles.expCard} card pressable`} onClick={() => onOpen(exp)}>
      <div className={styles.expHead}>
        <span className={`chip ${styles.sourceChip}`}>{exp.source}</span>
        <span className={`chip ${exp.observation_status === 'observed' ? styles.observedChip : styles.pendingChip}`}>
          {STATUS_LABEL[exp.observation_status]}
        </span>
        {!exp.enabled && <span className={`chip ${styles.offChip}`}>已停用</span>}
        <RightOutlined className={styles.chevron} />
      </div>
      <p className={styles.expFact}>{exp.fact}</p>
      {exp.decision && <p className={styles.expDecision}>尝试：{exp.decision}</p>}
      <p className={styles.expMeta}>
        {exp.situation ? `适用：${exp.situation} · ` : ''}
        更新 {monthDay(exp.updated_at.slice(0, 10))}
      </p>
    </button>
  );
}

export function ExperiencePage() {
  const { run, revision, poke } = useApp();
  const { message, modal } = AntApp.useApp();
  const { data: list, loading, error, reload } = useResource(() => api.listExperiences(), []);
  const [filter, setFilter] = useState<Filter>('all');

  // 编辑/新建表单状态：editing 为 null 表示新建。
  const [editing, setEditing] = useState<Experience | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [situation, setSituation] = useState('');
  const [fact, setFact] = useState('');
  const [reason, setReason] = useState('');
  const [decision, setDecision] = useState('');
  const [observation, setObservation] = useState('');
  const [obsStatus, setObsStatus] = useState<ObservationStatus>('pending');
  const [enabled, setEnabled] = useState(true);
  const [busy, setBusy] = useState(false);

  function openNew() {
    setEditing(null);
    setSituation('');
    setFact('');
    setReason('');
    setDecision('');
    setObservation('');
    setObsStatus('pending');
    setEnabled(true);
    setFormOpen(true);
  }

  function openEdit(exp: Experience) {
    setEditing(exp);
    setSituation(exp.situation);
    setFact(exp.fact);
    setReason(exp.reason_hypothesis ?? '');
    setDecision(exp.decision);
    setObservation(exp.observation);
    setObsStatus(exp.observation_status);
    setEnabled(exp.enabled);
    setFormOpen(true);
  }

  function closeForm() {
    if (busy) return;
    setFormOpen(false);
  }

  async function save() {
    if (!fact.trim() || !decision.trim()) {
      message.warning('请至少填写「已核实事实」和「改进尝试」。');
      return;
    }
    if (obsStatus === 'observed' && !observation.trim()) {
      message.warning('已观察时请补充一句后续观察。');
      return;
    }
    setBusy(true);
    try {
      if (editing) {
        await run(
          api.patchExperience(editing.id, {
            base_revision: revision,
            situation: situation.trim(),
            fact: fact.trim(),
            reason_hypothesis: reason.trim() ? reason.trim() : null,
            decision: decision.trim(),
            observation: observation.trim(),
            observation_status: obsStatus,
            enabled,
          }),
        );
      } else {
        await run(
          api.createExperience({
            goal_id: null,
            task_id: null,
            source: '手动记录',
            situation: situation.trim(),
            fact: fact.trim(),
            reason_hypothesis: reason.trim() ? reason.trim() : null,
            decision: decision.trim(),
            observation_status: obsStatus,
            observation: observation.trim(),
          }),
        );
      }
      message.success(editing ? '已保存' : '已记录');
      setFormOpen(false);
      poke();
      reload();
    } catch (e) {
      message.error(describeError(e, '保存失败,请重试。'));
    } finally {
      setBusy(false);
    }
  }

  function remove(exp: Experience) {
    modal.confirm({
      title: '删除经验',
      content: `确定删除这条经验吗？删除后不可恢复。`,
      okText: '删除',
      okButtonProps: { danger: true },
      cancelText: '取消',
      onOk: async () => {
        await run(api.deleteExperience(exp.id));
        message.success('已删除');
        setFormOpen(false);
        poke();
        reload();
      },
    });
  }

  const experiences = list ?? [];
  const filtered = filter === 'all' ? experiences : experiences.filter((e) => e.observation_status === filter);

  return (
    <div className="screen">
      <PageHeader
        title="经验"
        sub="把做事的体会沉淀下来，下次规划时参考"
        right={api.simulated ? <SimulatedBadge /> : undefined}
      />

      <div className={styles.toolbar}>
        <PillTabs
          block
          ariaLabel="经验筛选"
          options={[
            { label: '全部', value: 'all' },
            { label: '待观察', value: 'pending' },
            { label: '已观察', value: 'observed' },
          ]}
          value={filter}
          onChange={(v) => setFilter(v as Filter)}
        />
        <button className={`btn btn-primary ${styles.newBtn}`} onClick={openNew}>
          <PlusOutlined /> 记一条
        </button>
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

      {!loading && !error && filtered.length === 0 && (
        <div className="empty-box">
          <div className="ill">
            <EmptyIllustration kind="chat" />
          </div>
          <p>还没有经验。完成一件事后去「交流」里聊聊，或手动记一条。</p>
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="list-gap">
          {filtered.map((e) => (
            <ExperienceCard key={e.id} exp={e} onOpen={openEdit} />
          ))}
        </div>
      )}

      <Modal open={formOpen} onCancel={closeForm} title={editing ? '经验详情' : '记一条经验'} footer={null} centered>
        <div className={styles.form}>
          {editing && (
            <div className={styles.formMeta}>
              <span className={`chip ${styles.sourceChip}`}>{editing.source}</span>
              <span className="field-hint">更新 {monthDay(editing.updated_at.slice(0, 10))}</span>
            </div>
          )}

          <div className="field">
            <label className="label" htmlFor="exp-situation">适用情境</label>
            <input
              id="exp-situation"
              className="input"
              placeholder="什么情况下适用，如「时间被挤占时」"
              value={situation}
              onChange={(e) => setSituation(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="exp-fact">已核实事实</label>
            <textarea
              id="exp-fact"
              className="input"
              rows={2}
              placeholder="确实发生了、可验证的事"
              value={fact}
              onChange={(e) => setFact(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="exp-reason">待核实原因（可选）</label>
            <textarea
              id="exp-reason"
              className="input"
              rows={2}
              placeholder="可能的原因，还没完全确认"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="exp-decision">改进尝试</label>
            <textarea
              id="exp-decision"
              className="input"
              rows={2}
              placeholder="决定下次怎么做"
              value={decision}
              onChange={(e) => setDecision(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="exp-status">观察状态</label>
            <Select
              id="exp-status"
              style={{ width: '100%' }}
              value={obsStatus}
              onChange={(v) => setObsStatus(v)}
              options={[
                { label: '待观察（还没试过）', value: 'pending' },
                { label: '已观察（有结果了）', value: 'observed' },
              ]}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="exp-observation">
              后续观察{obsStatus === 'observed' ? '' : '（可选）'}
            </label>
            <textarea
              id="exp-observation"
              className="input"
              rows={2}
              placeholder={obsStatus === 'observed' ? '试过后发生了什么' : '还没试过可留空'}
              value={observation}
              onChange={(e) => setObservation(e.target.value)}
            />
          </div>

          {editing && (
            <div className={styles.toggleRow}>
              <span className="label">启用</span>
              <Switch checked={enabled} onChange={setEnabled} />
            </div>
          )}

          <div className={styles.formBtns}>
            {editing && (
              <button className={`btn btn-ghost ${styles.delBtn}`} onClick={() => remove(editing)}>
                <DeleteOutlined /> 删除
              </button>
            )}
            <button
              className={`btn btn-primary ${styles.saveBtn}`}
              disabled={busy}
              onClick={save}
            >
              {busy ? '保存中…' : '保存'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
