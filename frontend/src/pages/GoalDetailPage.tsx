import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { App as AntApp, Modal, Spin } from 'antd';
import {
  ArrowLeftOutlined,
  CalendarOutlined,
  EditOutlined,
  MessageOutlined,
  RetweetOutlined,
} from '@ant-design/icons';
import {
  api,
  describeError,
  minutesLabel,
  monthDay,
  weekdayLabel,
  type ChangeAction,
  type ChangeRecord,
  type PlanProposal,
  type Task,
} from '../api';
import { useApp } from '../store/AppContext';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge, StatusChip } from '../components/widgets';
import { PillTabs } from '../components/PillTabs';
import { EmptyIllustration } from '../components/Illustrations';
import { FeedbackModal } from '../components/FeedbackModal';
import { AvailabilityEditor } from '../components/AvailabilityEditor';
import { ProposalPreview } from '../components/ProposalPreview';
import { CalendarPanel } from '../components/CalendarPanel';
import styles from './GoalDetailPage.module.css';

const ACTION_LABEL: Record<ChangeAction, string> = {
  initial_plan_accepted: '初始计划',
  adjustment_accepted: '调整方案',
  feedback_saved: '任务进展',
  goal_edited: '目标编辑',
  budget_edited: '预算调整',
};

function fmtTime(iso: string): string {
  const d = new Date(iso);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getMonth() + 1}月${d.getDate()}日 ${hh}:${mm}`;
}

export function GoalDetailPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { run, revision, poke } = useApp();
  const { message, modal } = AntApp.useApp();
  const today = api.serverToday || new Date().toISOString().slice(0, 10);

  const detail = useResource(() => api.getGoal(id), [id]);
  const changes = useResource(() => api.listChanges(id), [id]);

  const [tab, setTab] = useState<'tasks' | 'calendar' | 'changes'>('tasks');
  const [feedbackTask, setFeedbackTask] = useState<Task | null>(null);
  const [adjustPrompt, setAdjustPrompt] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [availOpen, setAvailOpen] = useState(false);
  const [preview, setPreview] = useState<PlanProposal | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);

  // 编辑表单
  const [editTitle, setEditTitle] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editDeadline, setEditDeadline] = useState('');
  const [editBusy, setEditBusy] = useState(false);

  const goal = detail.data?.goal;
  const tasks = detail.data?.tasks ?? [];
  const availability = detail.data?.availability ?? [];

  function deleteDraft() {
    if(!goal || goal.status!=='draft' || tasks.length) return;
    const draftId=goal.id;
    const at=revision;
    modal.confirm({title:'删除草稿',content:`确定删除“${goal.title}”吗？该草稿及其待确认方案、聊天会被删除，无法恢复。其他目标和共享时间预算保留；关联的已保存经验保留并停用。`,
      okText:'删除草稿',cancelText:'取消',okButtonProps:{danger:true},onOk:async()=>{
        try {
          await run(api.deleteDraft(draftId,{base_revision:at,confirm_delete:true}));
          message.success('草稿已删除');poke();navigate('/goals',{replace:true});
        } catch(e){message.error(describeError(e,'删除失败，请刷新后重试。'));throw e;}
      }});
  }

  function openEdit() {
    if (!goal) return;
    setEditTitle(goal.title);
    setEditDesc(goal.description);
    setEditDeadline(goal.deadline);
    setEditOpen(true);
  }

  async function saveEdit() {
    if (!goal) return;
    setEditBusy(true);
    try {
      await run(api.patchGoal(goal.id, { base_revision: revision, title: editTitle, description: editDesc, deadline: editDeadline }));
      message.success('目标已更新');
      setEditOpen(false);
      poke();
    } catch (e) {
      message.error(describeError(e, '保存失败,请重试。'));
    } finally {
      setEditBusy(false);
    }
  }

  async function generateProposal(kind: 'initial' | 'adjust', useExperiences = true) {
    if (!goal) return;
    try {
      const res = await run(api.generateProposal(goal.id, { base_revision: revision, kind, use_experiences:useExperiences }));
      setPreview(res.data);
    } catch (e) {
      message.error(describeError(e, '生成失败,请重试。'));
    }
  }

  async function openSummaryProposal(summaryId: string) {
    try {
      const res = await run(api.getProposal(summaryId));
      setPreview(res.data);
    } catch (e) {
      message.error(describeError(e, '加载草案失败。'));
    }
  }

  async function acceptPreview() {
    if (!preview) return;
    setPreviewBusy(true);
    try {
      await run(api.acceptProposal(preview.id, { base_revision: revision }));
      message.success('计划已保存');
      setPreview(null);
      poke();
    } catch (e) {
      message.error(describeError(e, '确认失败,请重试。'));
    } finally {
      setPreviewBusy(false);
    }
  }

  async function rejectPreview() {
    if (!preview) return;
    setPreviewBusy(true);
    try {
      await run(api.rejectProposal(preview.id, { reason: '用户放弃该草案' }));
      setPreview(null);
      poke();
    } catch (e) {
      message.error(describeError(e, '操作失败。'));
    } finally {
      setPreviewBusy(false);
    }
  }

  const sortedTasks = [...tasks].sort((a, b) => {
    const ad = a.scheduled_date ?? '9999-12-31';
    const bd = b.scheduled_date ?? '9999-12-31';
    return ad === bd ? a.title.localeCompare(b.title) : ad.localeCompare(bd);
  });

  if (detail.loading && !goal) {
    return (
      <div className="screen">
        <div className="center-spin">
          <Spin />
        </div>
      </div>
    );
  }

  if (detail.error || !goal) {
    return (
      <div className="screen">
        <div className="empty-box">
          <p>{detail.error ?? '目标不存在。'}</p>
          <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => navigate('/goals')}>
            返回目标列表
          </button>
        </div>
      </div>
    );
  }

  const isDraft = goal.status === 'draft' && tasks.length === 0;

  return (
    <div className="screen">
      <PageHeader
        title={
          <span className={styles.titleRow}>
            <button className={styles.back} onClick={() => navigate(-1)} aria-label="返回">
              <ArrowLeftOutlined />
            </button>
            {goal.title}
          </span>
        }
        sub={
          <>
            截止 {monthDay(goal.deadline)} ·{' '}
            <span className={`chip ${goal.status === 'active' ? styles.activeChip : styles.draftChip}`}>
              {goal.status === 'active' ? '进行中' : '草稿'}
            </span>
          </>
        }
        right={
          <>
            {detail.data && api.simulated ? <SimulatedBadge /> : null}
            <button className={styles.iconBtn} onClick={openEdit} aria-label="编辑目标">
              <EditOutlined />
            </button>
          </>
        }
      />

      {goal.description && <p className={styles.desc}>{goal.description}</p>}
      {isDraft&&<button className="btn btn-ghost" onClick={deleteDraft}>删除草稿</button>}

      {detail.data!.pending_proposals.length > 0 && (
        <div className={styles.pending}>
          {detail.data!.pending_proposals.map((p) => (
            <button key={p.id} className={styles.pendingBtn} onClick={() => openSummaryProposal(p.id)}>
              <span className={styles.pendingDot} />
              {p.kind === 'initial' ? '有一份初始计划待确认' : '有一份调整方案待确认'}
              <span className={styles.pendingGo}>查看 →</span>
            </button>
          ))}
        </div>
      )}

      <div className={styles.tabs}>
        <PillTabs
          block
          ariaLabel="详情视图"
          options={[
            { label: '任务', value: 'tasks' },
            { label: '日历', value: 'calendar' },
            { label: '记录', value: 'changes' },
          ]}
          value={tab}
          onChange={(v) => setTab(v)}
        />
      </div>

      {tab === 'tasks' && (
        <div className={styles.tabBody}>
          {adjustPrompt && (
            <div className={styles.adjustPrompt}>
              <p className={styles.adjustPromptText}>这次没做完，剩余任务可能要顺延。</p>
              <div className={styles.adjustPromptRow}>
                <button
                  className="btn btn-primary"
                  onClick={() => {
                    setAdjustPrompt(false);
                    generateProposal('adjust');
                  }}
                >
                  生成调整方案
                </button>
                <button className="btn btn-ghost" onClick={() => setAdjustPrompt(false)}>
                  先不用
                </button>
              </div>
            </div>
          )}
          <div className={styles.taskActions}>
            {isDraft ? (
              <button className="btn btn-primary btn-block" onClick={() => generateProposal('initial')}>
                <RetweetOutlined /> 生成初始计划
              </button>
            ) : (
              <button className="btn btn-ghost btn-block" onClick={() => generateProposal('adjust')}>
                <RetweetOutlined /> 调整计划
              </button>
            )}
          </div>

          {tasks.length === 0 ? (
            <div className="empty-box">
              <div className="ill">
                <EmptyIllustration kind="task" />
              </div>
              <p>还没有任务,生成一份初始计划开始吧。</p>
            </div>
          ) : (
            <div className="list-gap">
              {sortedTasks.map((t) => (
                <div key={t.id} className={`${styles.task} card`}>
                  <button className={styles.taskMain} onClick={() => setFeedbackTask(t)}>
                    <StatusChip status={t.execution_status} />
                    <div className={styles.taskBody}>
                      <span className={styles.taskTitle}>{t.title}</span>
                      <span className={styles.taskMeta}>
                        {t.scheduled_date
                          ? `${monthDay(t.scheduled_date)} · ${weekdayLabel(t.scheduled_date)}`
                          : '未排期'}
                        {t.execution_status !== 'done'
                          ? ` · 剩 ${minutesLabel(t.remaining_minutes)}`
                          : ` · ${minutesLabel(t.estimated_minutes)}`}
                      </span>
                    </div>
                  </button>
                  <Link
                    viewTransition
                    to={`/chat?goal_id=${goal.id}&task_id=${t.id}`}
                    className={styles.taskChat}
                    aria-label={`聊聊「${t.title}」`}
                  >
                    <MessageOutlined />
                  </Link>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'calendar' && (
        <div className={styles.tabBody}>
          <button className="btn btn-ghost btn-block" onClick={() => setAvailOpen(true)}>
            <CalendarOutlined /> 编辑每日可用时间
          </button>
          <CalendarPanel goalId={goal.id} today={today} />
        </div>
      )}

      {tab === 'changes' && (
        <div className={styles.tabBody}>
          {changes.loading ? (
            <div className="center-spin">
              <Spin />
            </div>
          ) : changes.data && changes.data.length === 0 ? (
            <div className="empty-box">
              <p>还没有变更记录。</p>
            </div>
          ) : (
            <ol className={styles.timeline}>
              {(changes.data ?? []).map((c: ChangeRecord) => (
                <li key={c.id} className={styles.timelineItem}>
                  <span className={styles.timelineDot} />
                  <div className={styles.timelineBody}>
                    <span className={styles.timelineHead}>
                      <span className="chip" style={{ background: 'var(--lilac-soft)', color: '#6e5f86' }}>
                        {ACTION_LABEL[c.action]}
                      </span>
                      <span className={styles.timelineTime}>{fmtTime(c.created_at)}</span>
                    </span>
                    <span className={styles.timelineText}>{c.summary}</span>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}

      <FeedbackModal
        task={feedbackTask}
        open={feedbackTask != null}
        onClose={() => setFeedbackTask(null)}
        onSaved={(status) => {
          poke();
          // 没做完/受阻时顺手给一条生成调整方案的入口，形成「反馈 → 调整」的闭环
          setAdjustPrompt(status === 'partial' || status === 'blocked');
        }}
      />

      <AvailabilityEditor
        days={availability}
        open={availOpen}
        onClose={() => setAvailOpen(false)}
        onSaved={poke}
      />

      <Modal open={editOpen} onCancel={() => setEditOpen(false)} title="编辑目标" footer={null} centered>
        <div className={styles.editForm}>
          <div className="field">
            <label className="label" htmlFor="edit-title">标题</label>
            <input id="edit-title" className="input" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} maxLength={80} />
          </div>
          <div className="field">
            <label className="label" htmlFor="edit-desc">描述</label>
            <textarea id="edit-desc" className="textarea" value={editDesc} onChange={(e) => setEditDesc(e.target.value)} maxLength={500} />
          </div>
          <div className="field">
            <label className="label" htmlFor="edit-deadline">截止日期</label>
            <input id="edit-deadline" className="input" type="date" value={editDeadline} onChange={(e) => setEditDeadline(e.target.value)} />
          </div>
          <button className="btn btn-primary btn-block" disabled={editBusy || !editTitle.trim()} onClick={saveEdit}>
            {editBusy ? '保存中…' : '保存'}
          </button>
        </div>
      </Modal>

      {preview && (
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <div className={styles.overlayPanel}>
            <div className={styles.overlayHead}>
              <h2 className={styles.overlayTitle}>{preview.kind === 'initial' ? '初始计划预览' : '调整方案预览'}</h2>
              <button className={styles.overlayClose} onClick={() => setPreview(null)} aria-label="关闭">
                ×
              </button>
            </div>
            <ProposalPreview
              proposal={preview}
              busy={previewBusy}
              onAccept={acceptPreview}
              onReject={rejectPreview}
              onEdited={setPreview}
                onWithoutExperiences={()=>void generateProposal(preview.kind,false)}
            />
          </div>
        </div>
      )}
    </div>
  );
}
