import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, Spin, Switch } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { addDays, api, diffDays, describeError, toDateStr, type DayBudget, type PlanProposal } from '../api';
import { useApp } from '../store/AppContext';
import { ProposalPreview } from '../components/ProposalPreview';
import { Sparkle } from '../components/Illustrations';
import styles from './GoalNewPage.module.css';

const DRAFT_KEY = 'ict.goal-draft';

type Draft = { title: string; description: string; deadline: string; dailyMinutes: string; replaceBudget: boolean };

function readDraft(): Partial<Draft> | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Partial<Draft>) : null;
  } catch {
    return null;
  }
}

export function GoalNewPage() {
  const navigate = useNavigate();
  const { run, revision } = useApp();
  const { message } = AntApp.useApp();
  const today = api.serverToday || toDateStr(new Date());
  const draft = useMemo(readDraft, []);

  const [title, setTitle] = useState(draft?.title ?? '');
  const [description, setDescription] = useState(draft?.description ?? '');
  const [deadline, setDeadline] = useState(draft?.deadline || addDays(today, 7));
  const [dailyMinutes, setDailyMinutes] = useState(draft?.dailyMinutes || '60');
  const [replaceBudget, setReplaceBudget] = useState(draft?.replaceBudget ?? true);

  const [step, setStep] = useState<'form' | 'generating' | 'preview'>('form');
  const [goalId, setGoalId] = useState<string | null>(null);
  const [proposal, setProposal] = useState<PlanProposal | null>(null);
  const [proposalRevision, setProposalRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  // 表单随时存草稿,离开页面再回来（或误触返回）不用重填。
  useEffect(() => {
    if (step !== 'form') return;
    sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ title, description, deadline, dailyMinutes, replaceBudget } satisfies Draft),
    );
  }, [step, title, description, deadline, dailyMinutes, replaceBudget]);

  const titleOk = title.trim().length > 0;
  const deadlineOk = deadline.length > 0 && diffDays(today, deadline) >= 0;
  const minutesOk = Number(dailyMinutes) > 0;

  const days: DayBudget[] = useMemo(() => {
    if (!deadlineOk) return [];
    const list: DayBudget[] = [];
    const n = Number(dailyMinutes) || 0;
    let cursor = today;
    while (diffDays(today, cursor) <= diffDays(today, deadline)) {
      list.push({ date: cursor, available_minutes: n });
      cursor = addDays(cursor, 1);
    }
    return list;
  }, [today, deadline, deadlineOk, dailyMinutes]);

  async function generate() {
    if (!titleOk || !deadlineOk || !minutesOk) {
      message.warning('请先填写标题、截止日期和每日可用时间。');
      return;
    }
    setStep('generating');
    let createdGoalId: string | null = null;
    try {
      const created = await run(
        api.createGoal({
          base_revision: revision,
          title,
          description: description.trim(),
          deadline,
          available_minutes_by_date: days,
          replace_existing_budget: replaceBudget,
        }),
      );
      createdGoalId = created.data.id;
      setGoalId(createdGoalId);
      sessionStorage.removeItem(DRAFT_KEY);
      const prop = await run(
        api.generateProposal(created.data.id, {
          base_revision: created.meta.revision,
          kind: 'initial',
        }),
      );
      setGoalId(created.data.id);
      setProposal(prop.data);
      setProposalRevision(prop.meta.revision);
      setStep('preview');
    } catch (e) {
      message.error(describeError(e, '生成计划失败,请重试。'));
      // The goal is already persisted. Retry from its detail page instead of
      // creating a second goal after a model/network failure.
      if (createdGoalId) navigate(`/goals/${createdGoalId}`, { replace: true });
      else setStep('form');
    }
  }

  async function accept() {
    if (!proposal || !goalId) return;
    setBusy(true);
    try {
      await run(api.acceptProposal(proposal.id, { base_revision: proposalRevision }));
      message.success('计划已保存,开始行动吧');
      navigate(`/goals/${goalId}`, { replace: true, viewTransition: true });
    } catch (e) {
      message.error(describeError(e, '确认失败,请重试。'));
      setBusy(false);
    }
  }

  async function reject() {
    if (!proposal) return;
    setBusy(true);
    try {
      await run(api.rejectProposal(proposal.id, { reason: '用户放弃该草案' }));
      navigate('/goals', { replace: true, viewTransition: true });
    } catch (e) {
      message.error(describeError(e, '操作失败。'));
      setBusy(false);
    }
  }

  return (
    <div className="screen">
      <header className={styles.top}>
        <button className={styles.back} onClick={() => (step === 'form' ? navigate(-1) : setStep('form'))} aria-label="返回">
          <ArrowLeftOutlined />
        </button>
        <h1 className={styles.heading}>新建目标</h1>
      </header>

      <div className={styles.steps}>
        <span className={`${styles.step} ${step === 'form' || step === 'generating' ? styles.stepActive : ''}`}>1 目标信息</span>
        <span className={styles.stepLine} />
        <span className={`${styles.step} ${step === 'preview' ? styles.stepActive : ''}`}>2 计划预览</span>
      </div>

      {step === 'form' && (
        <div className={styles.form}>
          <div className="field">
            <label className="label" htmlFor="goal-title">
              想完成什么 <span style={{ color: 'var(--pink)' }}>*</span>
            </label>
            <input
              id="goal-title"
              className="input"
              placeholder="例如:课程期末复习"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={80}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="goal-desc">
              简单描述(可选)
            </label>
            <textarea
              id="goal-desc"
              className="textarea"
              placeholder="补充背景、范围或约束"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={500}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="goal-deadline">
              截止日期 <span style={{ color: 'var(--pink)' }}>*</span>
            </label>
            <input
              id="goal-deadline"
              className="input"
              type="date"
              min={today}
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </div>

          <div className="field">
            <label className="label" htmlFor="goal-minutes">
              每天可用时间(分钟)<span style={{ color: 'var(--pink)' }}>*</span>
            </label>
            <input
              id="goal-minutes"
              className="input"
              type="number"
              min={1}
              max={1440}
              inputMode="numeric"
              value={dailyMinutes}
              onChange={(e) => setDailyMinutes(e.target.value)}
            />
            <span className="field-hint">
              从今天到截止日期,每天按这个时间安排(之后可在目标页逐日调整)。
            </span>
          </div>

          <div className={styles.switchRow}>
            <div className={styles.switchText}>
              <span className="label">替换现有每日预算</span>
              <span className="field-hint">关闭时会把新时间合并进已有预算。</span>
            </div>
            <Switch checked={replaceBudget} onChange={setReplaceBudget} />
          </div>

          <button className="btn btn-primary btn-block" onClick={generate}>
            <Sparkle color="#fff" size={15} /> 生成计划草案
          </button>
        </div>
      )}

      {step === 'generating' && (
        <div className={styles.generating}>
          <Spin size="large" />
          <p className={styles.generatingText}>正在拆分任务、排期…</p>
        </div>
      )}

      {step === 'preview' && proposal && (
        <ProposalPreview
          proposal={proposal}
          busy={busy}
          onAccept={accept}
          onReject={reject}
          onEdited={setProposal}
            onWithoutExperiences={async()=>{
              if(!goalId) return;
              setBusy(true);
              try {
                const res=await run(api.generateProposal(goalId,{base_revision:proposalRevision,kind:'initial',use_experiences:false}));
                setProposal(res.data);setProposalRevision(res.meta.revision);
              } catch(e){message.error(describeError(e,'重新生成失败。'));}finally{setBusy(false);}
            }}
          acceptLabel="确认并保存计划"
        />
      )}
    </div>
  );
}
