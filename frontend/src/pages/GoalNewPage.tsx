import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App as AntApp, Spin, Switch } from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import { addDays, api, diffDays, describeError, newId, toDateStr, weekdayLabel } from '../api';
import { useApp } from '../store/AppContext';
import { DateField } from '../components/DateField';
import { Sparkle } from '../components/Illustrations';
import { durationInMinutes, expandGoalBudget, type BudgetRule, type Duration } from '../lib/goalBudget';
import styles from './GoalNewPage.module.css';

const DRAFT_KEY = 'ict.goal-draft';

type Draft = {
  title: string;
  description: string;
  deadline: string;
  duration: Duration;
  dailyMinutes?: string;
  budgetRules: BudgetRule[];
  replaceBudget: boolean;
};

function readDraft(): Partial<Draft> | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Partial<Draft>) : null;
  } catch {
    return null;
  }
}

function DurationFields({ value, onChange }: { value: Duration; onChange: (value: Duration) => void }) {
  return (
    <div className={styles.durationFields}>
      <label>
        <input className="input" type="number" min={0} max={24} step={1} inputMode="numeric"
          value={value.hours} onChange={(e) => onChange({ ...value, hours: e.target.value })} />
        小时
      </label>
      <label>
        <input className="input" type="number" min={0} max={59} step={1} inputMode="numeric"
          value={value.minutes} onChange={(e) => onChange({ ...value, minutes: e.target.value })} />
        分钟
      </label>
    </div>
  );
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
  const [duration, setDuration] = useState<Duration>(() => {
    if (draft?.duration) return draft.duration;
    const previous = Number(draft?.dailyMinutes || '60');
    return { hours: String(Math.floor(previous / 60)), minutes: String(previous % 60) };
  });
  const [budgetRules, setBudgetRules] = useState<BudgetRule[]>(draft?.budgetRules ?? []);
  const [replaceBudget, setReplaceBudget] = useState(draft?.replaceBudget ?? true);

  const [step, setStep] = useState<'form' | 'generating'>('form');

  // 表单随时存草稿,离开页面再回来（或误触返回）不用重填。
  useEffect(() => {
    if (step !== 'form') return;
    sessionStorage.setItem(
      DRAFT_KEY,
      JSON.stringify({ title, description, deadline, duration, budgetRules, replaceBudget } satisfies Draft),
    );
  }, [step, title, description, deadline, duration, budgetRules, replaceBudget]);

  function updateRule(id: string, changes: Partial<BudgetRule>) {
    setBudgetRules((rules) => rules.map((rule) => rule.id === id ? { ...rule, ...changes } : rule));
  }

  async function generate() {
    if (!title.trim() || !deadline || deadline < today || diffDays(today, deadline) >= 366) {
      message.warning('请填写目标名称，并选择从今天起 366 天内的截止日期。');
      return;
    }
    const defaultMinutes = durationInMinutes(duration);
    if (Number.isNaN(defaultMinutes)) {
      message.warning('请填写有效的默认时长，分钟填 0–59，总时长最多 24 小时。');
      return;
    }
    const seen = new Set<string>();
    for (const rule of budgetRules) {
      if (!rule.date || rule.date < today || rule.date > deadline || Number.isNaN(durationInMinutes(rule.duration))) {
        message.warning('请检查每条时间规则的日期和时长。日期须在今天到截止日之间。');
        return;
      }
      const key = `${rule.date}:${rule.repeatWeekly}`;
      if (seen.has(key)) {
        message.warning('同一天的同类时间规则请只保留一条。');
        return;
      }
      seen.add(key);
    }
    const days = expandGoalBudget(today, deadline, defaultMinutes, budgetRules);
    if (days.every((day) => day.available_minutes === 0)) {
      message.warning('请至少给一天留出可用时间。');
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
      sessionStorage.removeItem(DRAFT_KEY);
      const prop = await run(
        api.generateProposal(created.data.id, {
          base_revision: created.meta.revision,
          kind: 'initial',
        }),
      );
      // 第 2、3 步（编辑每日计划 / 预览计划）在独立整页里完成，不再用底部抽屉。
      navigate(`/goals/${created.data.id}/plan?proposal=${prop.data.id}`, {
        replace: true,
        viewTransition: true,
      });
    } catch (e) {
      message.error(describeError(e, '生成计划失败,请重试。'));
      // The goal is already persisted. Retry from its detail page instead of
      // creating a second goal after a model/network failure.
      if (createdGoalId) navigate(`/goals/${createdGoalId}`, { replace: true });
      else setStep('form');
    }
  }

  return (
    <div className="screen">
      <header className={styles.top}>
        <button className={styles.back} onClick={() => navigate(-1)} aria-label="返回">
          <ArrowLeftOutlined />
        </button>
        <h1 className={styles.heading}>新建目标</h1>
      </header>

      <div className={styles.steps}>
        <span className={`${styles.step} ${styles.stepActive}`}>1 目标信息</span>
        <span className={styles.stepLine} />
        <span className={styles.step}>2 编辑每日计划</span>
        <span className={styles.stepLine} />
        <span className={styles.step}>3 预览计划</span>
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
            <DateField id="goal-deadline" value={deadline} onChange={setDeadline}
              min={today} max={addDays(today, 365)} ariaLabel="截止日期" />
          </div>

          <div className="field">
            <div role="group" aria-labelledby="goal-budget-label">
              <span className="label" id="goal-budget-label">每天默认可用时间</span>
              <DurationFields value={duration} onChange={setDuration} />
            </div>
            <span className="field-hint">没有单独设置的日期沿用这个时长。</span>
          </div>

          <details className={styles.budgetRules} open={budgetRules.length > 0}>
            <summary>按日期调整{budgetRules.length ? `（${budgetRules.length}）` : ''}</summary>
            <div className={styles.ruleList}>
              <p className="field-hint">填 0 表示当天不安排。每周重复从选中日期开始，到目标截止为止，单次设置优先。</p>
              {budgetRules.map((rule, index) => (
                <div key={rule.id} role="group" aria-label={`时间规则 ${index + 1}`} className={styles.budgetRule}>
                  <div className={styles.ruleHeader}>
                    <DateField id={`budget-date-${rule.id}`} value={rule.date}
                      onChange={(date) => updateRule(rule.id, { date })}
                      min={today} max={deadline || undefined} ariaLabel="调整日期" />
                    <button type="button" className="btn btn-ghost"
                      onClick={() => setBudgetRules((rules) => rules.filter((item) => item.id !== rule.id))}>
                      移除
                    </button>
                  </div>
                  <DurationFields value={rule.duration}
                    onChange={(next) => updateRule(rule.id, { duration: next })} />
                  <label className={styles.repeatRule}>
                    <input type="checkbox" checked={rule.repeatWeekly}
                      onChange={(e) => updateRule(rule.id, { repeatWeekly: e.target.checked })} />
                    {rule.date ? `每周${weekdayLabel(rule.date).slice(1)}重复` : '每周重复'}
                  </label>
                </div>
              ))}
              <button type="button" className="btn btn-ghost"
                onClick={() => setBudgetRules((rules) => [...rules, {
                  id: newId(), date: '', duration, repeatWeekly: false,
                }])}>
                ＋ 添加日期
              </button>
            </div>
          </details>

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
    </div>
  );
}
