import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { App as AntApp, Spin } from 'antd';
import { ArrowLeftOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import {
  api,
  describeError,
  minutesLabel,
  monthDay,
  toDateStr,
  weekdayLabel,
  type DayBudget,
  type Goal,
  type PlanProposal,
  type Task,
  type TaskChange,
} from '../api';
import { useApp } from '../store/AppContext';
import { DateField } from '../components/DateField';
import { ProposalPreview } from '../components/ProposalPreview';
import styles from './PlanPage.module.css';

type Row = {
  key: string;
  title: string;
  estimated_minutes: number;
  scheduled_date: string | null;
  required: boolean;
  notes: string;
};

/**
 * 计划编排页（独立整页路由 /goals/:id/plan）。
 * 第一步目标信息在新建页完成；这里承担第 2 步「编辑每日计划」和第 3 步「预览计划」：
 * 直接点任务卡片改名称/时长/日期或新增，改完再进入预览确认，不再用「编辑」按钮切换只读态。
 */
export function PlanPage() {
  const { id = '' } = useParams();
  const [search] = useSearchParams();
  const proposalParam = search.get('proposal');
  const navigate = useNavigate();
  const { run, revision, poke } = useApp();
  const { message } = AntApp.useApp();
  const today = api.serverToday || toDateStr(new Date());

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [proposal, setProposal] = useState<PlanProposal | null>(null);
  const [days, setDays] = useState<DayBudget[]>([]);
  const [ownTasks, setOwnTasks] = useState<Task[]>([]);
  const [plannedByDate, setPlannedByDate] = useState<Record<string, number>>({});
  const [step, setStep] = useState<'edit' | 'preview'>('edit');
  const [rows, setRows] = useState<Row[]>([]);
  const [adjustDates, setAdjustDates] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const applyProposal = useCallback((next: PlanProposal) => {
    setProposal(next);
    setStep('edit');
    setExpanded(null);
    if (next.kind === 'initial') {
      setRows(
        next.changes
          .filter((c) => c.operation === 'create')
          .map((c) => ({
            key: c.task_id,
            title: c.after.title,
            estimated_minutes: c.after.estimated_minutes,
            scheduled_date: c.after.scheduled_date,
            required: c.after.required,
            notes: c.after.notes,
          })),
      );
    } else {
      const map: Record<string, string> = {};
      next.changes
        .filter((c) => c.operation === 'update')
        .forEach((c) => {
          map[c.task_id] = c.after.scheduled_date ?? '';
        });
      setAdjustDates(map);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const detail = await run(api.getGoal(id));
        if (!alive) return;
        const pending = detail.data.pending_proposals;
        const picked = (proposalParam && pending.find((p) => p.id === proposalParam)) || pending[0];
        setGoal(detail.data.goal);
        setOwnTasks(detail.data.tasks ?? []);
        setDays(
          detail.data.availability
            .filter((d) => d.date >= today && d.date <= detail.data.goal.deadline)
            .sort((a, b) => a.date.localeCompare(b.date)),
        );
        // 工作区里其他目标已占用的分钟数，用于把「可用预算」算成真正还能用的量。
        try {
          const cal = await run(api.getCalendar(id, today, detail.data.goal.deadline));
          if (alive) {
            const planned: Record<string, number> = {};
            cal.data.days.forEach((d) => {
              planned[d.date] = d.workspace_planned_remaining_minutes;
            });
            setPlannedByDate(planned);
          }
        } catch {
          if (alive) setPlannedByDate({});
        }
        if (!picked) {
          setProposal(null);
          return;
        }
        const res = await run(api.getProposal(picked.id));
        if (!alive) return;
        applyProposal(res.data);
      } catch (e) {
        if (alive) setError(describeError(e, '加载计划失败，请重试。'));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [id, proposalParam, run, today, applyProposal]);

  const isInitial = proposal?.kind === 'initial';
  const adjustChanges: TaskChange[] =
    proposal && !isInitial ? proposal.changes.filter((c) => c.operation === 'update') : [];

  const capacity = useMemo(() => {
    // 与后端一致：可用预算 = Σ 每天 max(0, 预算 − 其他目标占用)；
    // 本目标自己的未完成任务在重新排期时会被释放，所以先减掉自己的部分。
    const available = days.reduce((sum, d) => {
      const planned = plannedByDate[d.date] ?? 0;
      const own = ownTasks
        .filter(
          (t) =>
            t.goal_id === goal?.id &&
            t.execution_status !== 'done' &&
            t.scheduled_date === d.date,
        )
        .reduce((s, t) => s + (t.remaining_minutes ?? 0), 0);
      const occupied = Math.max(0, planned - own);
      return sum + Math.max(0, d.available_minutes - occupied);
    }, 0);
    const required = isInitial
      ? rows.reduce((s, r) => s + (Number(r.estimated_minutes) || 0), 0)
      : adjustChanges.reduce((s, c) => s + (c.after.remaining_minutes ?? c.after.estimated_minutes), 0);
    return { required, available, deficit: Math.max(0, required - available) };
  }, [days, plannedByDate, ownTasks, goal, isInitial, rows, adjustChanges]);

  function patchRow(key: string, part: Partial<Row>) {
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...part } : r)));
  }

  function addRow() {
    const key = `new-${Date.now()}`;
    setRows((list) => [
      ...list,
      {
        key,
        title: '',
        estimated_minutes: 30,
        scheduled_date: list[list.length - 1]?.scheduled_date ?? today,
        required: true,
        notes: '',
      },
    ]);
    setExpanded(key);
  }

  async function goPreview() {
    if (!proposal) return;
    if (isInitial) {
      const invalid = rows.find(
        (r) => !r.title.trim() || !Number.isFinite(Number(r.estimated_minutes)) || Number(r.estimated_minutes) < 1,
      );
      if (invalid) {
        message.warning('每一条任务都要有名称和至少 1 分钟的时长。');
        return;
      }
      if (rows.some((r) => !r.scheduled_date)) {
        message.warning('请为每条任务选择安排日期。');
        return;
      }
    }
    setBusy(true);
    try {
      const res = isInitial
        ? await run(
            api.patchProposal(proposal.id, {
              base_revision: revision,
              initial_tasks: rows.map((r) => ({
                title: r.title.trim(),
                estimated_minutes: Number(r.estimated_minutes),
                scheduled_date: r.scheduled_date,
                required: r.required,
                notes: r.notes,
              })),
            }),
          )
        : await run(
            api.patchProposal(proposal.id, {
              base_revision: revision,
              adjustments: adjustChanges.map((c) => ({
                task_id: c.task_id,
                scheduled_date: adjustDates[c.task_id] || null,
              })),
            }),
          );
      setProposal(res.data);
      setStep('preview');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      message.error(describeError(e, '校验失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    if (!proposal) return;
    setBusy(true);
    try {
      await run(api.acceptProposal(proposal.id, { base_revision: revision }));
      message.success('计划已保存');
      poke();
      navigate(`/goals/${id}`, { replace: true, viewTransition: true });
    } catch (e) {
      message.error(describeError(e, '确认失败，请重试。'));
    } finally {
      setBusy(false);
    }
  }

  async function reject() {
    if (!proposal) return;
    setBusy(true);
    try {
      await run(api.rejectProposal(proposal.id, { reason: '用户放弃该草案' }));
      message.success('已放弃这份草案');
      poke();
      navigate(`/goals/${id}`, { replace: true, viewTransition: true });
    } catch (e) {
      message.error(describeError(e, '操作失败。'));
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <div className="screen">
        <div className="center-spin">
          <Spin />
        </div>
      </div>
    );
  }

  if (error || !goal) {
    return (
      <div className="screen">
        <div className="empty-box">
          <p>{error ?? '目标不存在。'}</p>
          <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={() => navigate('/goals')}>
            返回目标列表
          </button>
        </div>
      </div>
    );
  }

  const back = () => navigate(`/goals/${goal.id}`, { viewTransition: true });

  return (
    <div className="screen">
      <header className={styles.top}>
        <button className={styles.back} onClick={back} aria-label="返回">
          <ArrowLeftOutlined />
        </button>
        <h1 className={styles.heading}>{isInitial ? '编辑每日计划' : '调整排期'}</h1>
      </header>

      <div className={styles.steps}>
        <span className={`${styles.step} ${styles.stepDone}`}>1 目标信息</span>
        <span className={styles.stepLine} />
        <span className={`${styles.step} ${step === 'edit' ? styles.stepActive : styles.stepDone}`}>
          2 {isInitial ? '编辑每日计划' : '调整排期'}
        </span>
        <span className={styles.stepLine} />
        <span className={`${styles.step} ${step === 'preview' ? styles.stepActive : ''}`}>3 预览计划</span>
      </div>

      {!proposal && (
        <div className="empty-box">
          <p>这个目标暂时没有待确认的计划。</p>
          <button className="btn btn-ghost" style={{ marginTop: 12 }} onClick={back}>
            回到目标
          </button>
        </div>
      )}

      {proposal && step === 'edit' && (
        <>
          <div className={styles.metrics}>
            <div className={styles.metric}>
              <span className={`num ${styles.metricNum}`}>{capacity.required}</span>
              <span className={styles.metricLabel}>{isInitial ? '任务总量' : '剩余任务'}</span>
            </div>
            <div className={styles.metric}>
              <span className={`num ${styles.metricNum}`}>{capacity.available}</span>
              <span className={styles.metricLabel}>可用预算</span>
            </div>
            <div className={styles.metric}>
              <span className={`num ${styles.metricNum} ${capacity.deficit > 0 ? styles.deficit : ''}`}>
                {capacity.deficit}
              </span>
              <span className={styles.metricLabel}>缺口</span>
            </div>
          </div>
          <p className={styles.metricUnit}>单位：分钟 · 点任务卡片可直接修改</p>

          {isInitial ? (
            <ul className={styles.list}>
              {rows.map((r) => (
                <li key={r.key} className={`${styles.card} card`}>
                  <button
                    className={styles.cardHead}
                    onClick={() => setExpanded(expanded === r.key ? null : r.key)}
                    aria-label={`编辑「${r.title || '未命名任务'}」`}
                  >
                    <span className={styles.cardTitle}>{r.title.trim() || '未命名任务'}</span>
                    <span className={styles.cardMeta}>
                      {r.scheduled_date
                        ? `${monthDay(r.scheduled_date)} · ${weekdayLabel(r.scheduled_date)}`
                        : '未排期'}
                      {' · '}
                      {minutesLabel(Number(r.estimated_minutes) || 0)}
                    </span>
                    <EditOutlined className={styles.cardEdit} />
                  </button>
                  {expanded === r.key && (
                    <div className={styles.cardBody}>
                      <div className="field">
                        <label className="label" htmlFor={`t-${r.key}`}>
                          任务名称
                        </label>
                        <input
                          id={`t-${r.key}`}
                          className="input"
                          value={r.title}
                          maxLength={80}
                          placeholder="这条任务要做什么"
                          onChange={(e) => patchRow(r.key, { title: e.target.value })}
                        />
                      </div>
                      <div className={styles.two}>
                        <div className="field">
                          <label className="label" htmlFor={`m-${r.key}`}>
                            时长(分钟)
                          </label>
                          <input
                            id={`m-${r.key}`}
                            className="input"
                            type="number"
                            min={1}
                            max={1440}
                            inputMode="numeric"
                            value={r.estimated_minutes}
                            onChange={(e) =>
                              patchRow(r.key, { estimated_minutes: Number(e.target.value) })
                            }
                          />
                        </div>
                        <div className="field">
                          <label className="label" htmlFor={`d-${r.key}`}>
                            安排日期
                          </label>
                          <DateField
                            id={`d-${r.key}`}
                            value={r.scheduled_date ?? ''}
                            onChange={(v) => patchRow(r.key, { scheduled_date: v || null })}
                            min={today}
                            max={goal.deadline}
                            ariaLabel="安排日期"
                          />
                        </div>
                      </div>
                      <div className={styles.cardActions}>
                        <button
                          className="btn btn-ghost"
                          onClick={() => {
                            setRows((list) => list.filter((x) => x.key !== r.key));
                            setExpanded(null);
                          }}
                        >
                          删除这条
                        </button>
                        <button className="btn btn-primary" onClick={() => setExpanded(null)}>
                          完成
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <ul className={styles.list}>
              {adjustChanges.map((c) => (
                <li key={c.task_id} className={`${styles.card} card`}>
                  <div className={styles.cardHeadPlain}>
                    <span className={styles.cardTitle}>{c.after.title}</span>
                    <span className={styles.cardMeta}>
                      原 {c.before?.scheduled_date ? monthDay(c.before.scheduled_date) : '未排期'}
                      {' → '}
                      现{' '}
                      {adjustDates[c.task_id] ? monthDay(adjustDates[c.task_id]) : '未排期'}
                    </span>
                  </div>
                  <div className={styles.cardBody}>
                    <div className="field">
                      <label className="label" htmlFor={`a-${c.task_id}`}>
                        安排日期
                      </label>
                      <DateField
                        id={`a-${c.task_id}`}
                        value={adjustDates[c.task_id] ?? ''}
                        onChange={(v) => setAdjustDates((m) => ({ ...m, [c.task_id]: v }))}
                        min={today}
                        max={goal.deadline}
                        ariaLabel="安排日期"
                      />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {isInitial && (
            <button className="btn btn-ghost btn-block" onClick={addRow}>
              <PlusOutlined /> 添加任务
            </button>
          )}

          <div className={styles.footer}>
            <button className="btn btn-primary btn-block" onClick={goPreview} disabled={busy}>
              {busy ? '校验中…' : '下一步：预览'}
            </button>
            <button className="btn btn-ghost btn-block" onClick={reject} disabled={busy}>
              放弃草案
            </button>
          </div>
        </>
      )}

      {proposal && step === 'preview' && (
        <>
          <ProposalPreview
            proposal={proposal}
            busy={busy}
            onAccept={accept}
            onReject={reject}
            acceptLabel="确认并保存计划"
          />
          <button className="btn btn-ghost btn-block" onClick={() => setStep('edit')} disabled={busy}>
            返回修改
          </button>
        </>
      )}
    </div>
  );
}
