import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { App as AntApp, Select, Spin } from 'antd';
import { SendOutlined } from '@ant-design/icons';
import { api, describeError, isRevisionConflict, type ChatTurn, type Goal, type Message, type ReviewResponse, type Task } from '../api';
import { useApp } from '../store/AppContext';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge } from '../components/widgets';
import { EmptyIllustration } from '../components/Illustrations';
import styles from './ChatPage.module.css';

type LocalMessage = { key: string; role: 'user' | 'assistant'; content: string };

const STATUS_LABEL: Record<string, string> = {
  done: '已完成',
  partial: '部分完成',
  blocked: '受阻',
  unknown: '不确定',
};

function shortMinutes(minutes: number | null | undefined): string {
  return typeof minutes === 'number' ? `${minutes} 分钟` : '';
}

export function ChatPage() {
  const { run, revision, poke } = useApp();
  const { message } = AntApp.useApp();
  const [params] = useSearchParams();
  const taskId = params.get('task_id');
  const queryGoalId = params.get('goal_id');

  const goals = useResource(() => api.listGoals(), []);
  const [goalId, setGoalId] = useState<string | null>(queryGoalId);

  const messages = useResource<Message[]>(
    () =>
      goalId
        ? api.listMessages(goalId)
        : Promise.resolve({
            data: [],
            meta: { request_id: '', revision, provider: 'mock', simulated: false, server_time: '' },
            store_conversation_history: true,
          }),
    [goalId],
  );

  // 从任务卡片跳进来时,把那条任务的标题显示出来,避免"我在说哪件事"。
  const detail = useResource(
    () => (goalId ? api.getGoal(goalId) : Promise.resolve(null as never)),
    [goalId],
  );
  const contextTask: Task | undefined = taskId
    ? detail.data?.tasks.find((t) => t.id === taskId)
    : undefined;
  const historyOn =
    (messages.envelope as unknown as { store_conversation_history?: boolean } | null)
      ?.store_conversation_history !== false;

  const [mode,setMode] = useState<'chat'|'review'>('chat');
  const [acting,setActing] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  // 关闭留存时后端不保存,当次对话靠本地这份列表显示;留存开启时等服务端历史追上就清掉。
  const [session, setSession] = useState<LocalMessage[]>([]);
  const [lastTurn, setLastTurn] = useState<ChatTurn | null>(null);
  // 卡片绑定"生成时的目标 + 版本",切目标或数据变了就不能再拿它提交。
  const [turnAt, setTurnAt] = useState<{ goalId: string; revision: number } | null>(null);
  // 复盘卡独立存放：feedback/availability 确认会清掉 lastTurn，但复盘卡不应被连带清掉。
  const [reflection, setReflection] = useState<ReviewResponse | null>(null);
  const [reflectionAt, setReflectionAt] = useState<{ goalId: string; revision: number } | null>(null);
  const activeGoal = useRef(goalId);
  activeGoal.current=goalId;
  const seq = useRef(0);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = goals.data ?? [];
    if (!goalId && list.length > 0) {
      setGoalId((list.find((g) => g.status === 'active') ?? list[0]).id);
    }
  }, [goals.data, goalId]);

  // 切换目标:旧目标的建议不能留着被误确认。
  useEffect(() => {
    setLastTurn(null);
    setTurnAt(null);
    setReflection(null);
    setReflectionAt(null);
    setSession([]);
  }, [goalId, taskId]);

  useEffect(() => {
    if (!historyOn) return;
    const history = messages.data ?? [];
    setSession((prev) => {
      if (prev.length === 0) return prev;
      const tail = history.slice(-prev.length);
      const covered =
        tail.length === prev.length &&
        tail.every((m, i) => m.role === prev[i].role && m.content === prev[i].content);
      return covered ? [] : prev;
    });
  }, [messages.data, historyOn]);

  // 滚到整页底部，而不是把锚点对齐视口底部：底部有固定导航和悬浮输入框，
  // 对齐视口底部会把动作卡片的按钮压在导航下面，点下去命中的是导航而不是按钮。
  useEffect(() => {
    const el = document.scrollingElement ?? document.documentElement;
    const id = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
    });
    return () => cancelAnimationFrame(id);
  }, [messages.data, session, lastTurn]);

  function pushLocal(role: LocalMessage['role'], content: string) {
    seq.current += 1;
    setSession((prev) => [...prev, { key: `local-${seq.current}`, role, content }]);
  }

  /** 卡片生成后数据又变了:提示重新核对,不再用新版本号包装旧建议。 */
  function ensureFresh(): boolean {
    if (!turnAt || !goalId) return true;
    if (turnAt.goalId !== goalId) {
      message.warning('这条建议属于上一个目标，请重新生成。');
      setLastTurn(null);
      setTurnAt(null);
      return false;
    }
    if (turnAt.revision !== revision) {
      message.warning('数据已经更新，请重新核对这条建议。');
      setLastTurn(null);
      setTurnAt(null);
      return false;
    }
    return true;
  }

  async function send() {
    const t = text.trim();
    if (!t || !goalId || sending) return;
    setSending(true);
    setText('');
    try {
      const at = { goalId, revision };
      const res = await run(
        mode==='review'
          ? api.runReview(goalId,{base_revision:revision,text:t,task_id:contextTask?.id})
              .then(res=>({...res,data:{reply:res.data.reply,clarification:res.data.questions.join(' ')||null,
                feedback_suggestion:null,availability_suggestion:[],proposal_id:null,history_stored:false,
                review_result:res.data} as ChatTurn}))
          : api.sendMessage({ base_revision: revision, text: t, goal_id: goalId, task_id: contextTask?.id }),
      );
      if(activeGoal.current!==at.goalId) return;
      at.revision=res.meta.revision;
      // 服务端已经存了这次对话时，本地不再留副本，避免历史回来时重复显示
      if (res.data.history_stored) {
        setSession([]);
        messages.reload();
      } else {
        pushLocal('user', t);
        if (res.data.reply) pushLocal('assistant', res.data.reply);
      }
      setLastTurn(res.data);
      setTurnAt(at);
      setReflection(res.data.review_result ?? null);
      setReflectionAt(res.data.review_result ? at : null);
    } catch (e) {
      setText(t);
      message.error(describeError(e, '发送失败,请重试。'));
    } finally {
      setSending(false);
    }
  }

  async function confirmSuggestion(turn: ChatTurn) {
    const s = turn.feedback_suggestion;
    if (!s || acting || !ensureFresh()) return;
    setActing(true);
    try {
      const res = await run(
        api.saveFeedback(s.task_id, {
          base_revision: revision,
          execution_status: s.execution_status,
          remaining_minutes: s.remaining_minutes,
          spent_minutes: s.spent_minutes,
          note: s.note || undefined,
          is_correction: false,
        }),
      );
      message.success('已记录');
      setLastTurn(prev=>prev?{...prev,feedback_suggestion:null}:null);
      setTurnAt({goalId:goalId!,revision:res.meta.revision});
      poke();
      messages.reload();
    } catch (e) {
      // 版本冲突说明这条建议已经过期，直接丢掉，避免用户反复点
      if (isRevisionConflict(e)) dismiss();
      message.error(describeError(e, '记录失败,请重试。'));
    } finally {setActing(false);}
  }

  async function confirmAvailability(turn: ChatTurn) {
    const days = turn.availability_suggestion ?? [];
    if (!days.length || acting || !ensureFresh()) return;
    setActing(true);
    try {
      const res = await run(api.patchAvailability({ base_revision: turnAt!.revision, days }));
      message.success('可用时间已保存');
      setLastTurn(prev=>prev?{...prev,availability_suggestion:[]}:null);
      setTurnAt({goalId:goalId!,revision:res.meta.revision});
      poke();
      messages.reload();
      detail.reload();
    } catch (e) {
      if (isRevisionConflict(e)) dismiss();
      message.error(describeError(e, '保存失败,请重试。'));
    } finally {setActing(false);}
  }

  function dismiss() {
    setLastTurn(null);
    setTurnAt(null);
  }

  /** 复盘卡过期校验：独立于 lastTurn，绑定生成时的目标 + 版本。 */
  function ensureReflectionFresh(): boolean {
    if (!reflectionAt || !goalId) return true;
    if (reflectionAt.goalId !== goalId) {
      message.warning('这条复盘属于上一个目标，请重新生成。');
      dismissReflection();
      return false;
    }
    if (reflectionAt.revision !== revision) {
      message.warning('数据已经更新，请重新核对这条复盘。');
      dismissReflection();
      return false;
    }
    return true;
  }

  function dismissReflection() {
    setReflection(null);
    setReflectionAt(null);
  }

  async function confirmReflection() {
    const candidate=reflection?.experience_suggestion;
    if (!candidate || acting || !ensureReflectionFresh()) return;
    if(candidate.title.length>120){message.warning('经验标题较长，请重新整理为120字以内。');return;}
    setActing(true);
    try {
      await run(api.createExperience({
        base_revision:reflectionAt!.revision,confirm_save:true,
        goal_id:goalId,task_id:contextTask?.id??null,
        title:candidate.title,situation:'',applicability:candidate.applicable_when,
        lesson:candidate.lesson,limitations:candidate.limitations,
        evidence_status:candidate.evidence_status,outcome:'unknown',
        source_refs:candidate.source_refs,...reflection!.review,
      }));
      message.success('已保存到经验库，尚未启用');dismissReflection();poke();
    } catch(e){message.error(describeError(e,'保存失败。'));}
    finally{setActing(false);}
  }

  const goalList = goals.data ?? [];
  const contextGoal: Goal | undefined = goalList.find((g) => g.id === goalId);
  const history = messages.data ?? [];
  const suggestionTask = lastTurn?.feedback_suggestion
    ? detail.data?.tasks.find((x) => x.id === lastTurn.feedback_suggestion?.task_id)
    : undefined;
  const hasSuggestions =
    !!lastTurn?.feedback_suggestion ||
    (lastTurn?.availability_suggestion?.length ?? 0) > 0 ||
    !!lastTurn?.proposal_id ||
    !!reflection;
  const showEmpty =
    !messages.loading && history.length === 0 && session.length === 0 && !lastTurn && !reflection;

  return (
    <div className={`screen ${styles.screen}`}>
      <PageHeader
        title="交流"
        sub="说说进展,我来帮你调整计划"
        right={api.simulated ? <SimulatedBadge /> : undefined}
      />

      {goalList.length > 1 && (
        <div className={styles.context}>
          <span className="label">当前目标</span>
          <Select
            style={{ width: '100%' }}
            value={goalId ?? undefined}
            disabled={sending||acting}
            onChange={(v) => setGoalId(v)}
            options={goalList.map((g) => ({ label: g.title, value: g.id }))}
          />
        </div>
      )}

      {contextTask && (
        <div className={styles.taskChip}>
          <span className={styles.taskChipLabel}>正在说</span>
          <span className={styles.taskChipTitle}>{contextTask?.title ?? '这条任务'}</span>
        </div>
      )}

      {!historyOn && (
        <p className={styles.historyOff}>
          聊天留存已关闭：这次对话不会保存，离开页面后不再显示；任务和进度照常记录。
        </p>
      )}

      <label>本次交流 <Select aria-label="交流方式" value={mode} disabled={sending||acting}
        onChange={setMode} options={[{value:'chat',label:'聊天与进度'},{value:'review',label:'复盘与经验'}]}/></label>
      <div className={styles.chatWrap}>
        {messages.loading && session.length === 0 && (
          <div className="center-spin">
            <Spin />
          </div>
        )}

        {showEmpty && (
          <div className="empty-box">
            <div className="ill">
              <EmptyIllustration kind="chat" />
            </div>
            <p>和我聊聊进度吧,比如「单元3做完了」或「今天太忙,顺延一下」。</p>
          </div>
        )}

        {(history.length > 0 || session.length > 0 || hasSuggestions) && (
          <div className={styles.messages}>
            {history.map((m) => (
              <div
                key={m.id}
                className={`${styles.bubble} ${m.role === 'user' ? styles.user : styles.assistant}`}
              >
                {m.content}
              </div>
            ))}

            {session.map((m) => (
              <div
                key={m.key}
                className={`${styles.bubble} ${m.role === 'user' ? styles.user : styles.assistant}`}
              >
                {m.content}
              </div>
            ))}

            {lastTurn?.clarification && !lastTurn.feedback_suggestion && (
              <div className={styles.clarify}>{lastTurn.clarification}</div>
            )}

            {lastTurn?.feedback_suggestion && (
              <div className={styles.actionCard}>
                <p className={styles.actionTitle}>确认这条记录</p>
                <p className={styles.actionText}>
                  {suggestionTask ? `${suggestionTask.title} · ` : ''}
                  {STATUS_LABEL[lastTurn.feedback_suggestion.execution_status] ??
                    lastTurn.feedback_suggestion.execution_status}
                  {lastTurn.feedback_suggestion.execution_status === 'partial' &&
                  lastTurn.feedback_suggestion.remaining_minutes != null
                    ? ` · 还剩 ${shortMinutes(lastTurn.feedback_suggestion.remaining_minutes)}`
                    : ''}
                  {lastTurn.feedback_suggestion.spent_minutes != null
                    ? ` · 已花 ${shortMinutes(lastTurn.feedback_suggestion.spent_minutes)}`
                    : ''}
                </p>
                <p className={styles.actionHint}>
                  {lastTurn.clarification ?? '确认后才会写进正式记录。'}
                </p>
                <div className={styles.actionBtns}>
                  <button className="btn btn-primary" disabled={acting||lastTurn.feedback_suggestion.needs_clarification} onClick={() => confirmSuggestion(lastTurn)}>
                    确认记录
                  </button>
                  <button className="btn btn-ghost" onClick={()=>setLastTurn(prev=>prev?{...prev,feedback_suggestion:null}:null)}>
                    先不管
                  </button>
                </div>
              </div>
            )}

            {reflection && (
              <div className={styles.actionCard}>
                <p className={styles.actionTitle}>沉淀一条经验</p>
                {reflection.review.facts.map((f,i)=><p key={i}>事实与报告：{f.statement}</p>)}
                {reflection.review.cause_hypotheses.map((h,i)=><p key={i}>
                  可能原因（{h.origin==='user_reported'?'用户提出':'模型建议'}）：{h.statement}</p>)}
                {reflection.review.trial&&<p>
                  {reflection.review.trial.decision==='user_decided'?'决定尝试':'建议尝试'}：{reflection.review.trial.action}</p>}
                {reflection.review.observations.map((o,i)=><p key={i}>观察：{o.statement}</p>)}
                {reflection.experience_suggestion&&<>
                  <p>{reflection.experience_suggestion.title} · {reflection.experience_suggestion.evidence_status==='pending_observation'?'待观察':'已有用户报告的观察'}</p>
                  <p>适用：{reflection.experience_suggestion.applicable_when}</p>
                  <p>方法：{reflection.experience_suggestion.lesson}</p>
                  <p>限制：{reflection.experience_suggestion.limitations}</p>
                </>}
                {reflection.experience_references.map(ref=><p key={ref.experience_id}>
                  参考经验：<Link to="/experiences">{ref.experience_id}</Link> · {ref.application_reason}</p>)}
                <p className={styles.actionHint}>确认后保存到经验库，之后可查看、更正或停用。</p>
                <div className={styles.actionBtns}>
                  <button className="btn btn-primary" disabled={acting||!reflection.experience_suggestion} onClick={confirmReflection}>
                    沉淀到经验库
                  </button>
                  <button className="btn btn-ghost" onClick={dismissReflection}>
                    先不管
                  </button>
                </div>
              </div>
            )}

            {(lastTurn?.availability_suggestion?.length ?? 0) > 0 && (
              <div className={styles.actionCard}>
                <p className={styles.actionTitle}>确认新的可用时间</p>
                <ul className={styles.dayList}>
                  {(lastTurn?.availability_suggestion ?? []).map((d) => (
                    <li key={d.date}>
                      <span>{d.date}</span>
                      <strong>{d.available_minutes} 分钟</strong>
                    </li>
                  ))}
                </ul>
                <p className={styles.actionHint}>确认后才会保存,不会自动重排现有任务。</p>
                <div className={styles.actionBtns}>
                  <button
                    className="btn btn-primary"
                    disabled={acting}
                    onClick={() => lastTurn && confirmAvailability(lastTurn)}
                  >
                    保存可用时间
                  </button>
                  <button className="btn btn-ghost" onClick={()=>setLastTurn(prev=>prev?{...prev,availability_suggestion:[]}:null)}>
                    先不改
                  </button>
                </div>
              </div>
            )}

            {lastTurn?.proposal_id && (
              <div className={styles.actionCard}>
                <p className={styles.actionText}>{lastTurn.clarification ?? '调整方案已生成。'}</p>
                <Link viewTransition to={`/goals/${contextGoal?.id ?? ''}`} className="btn btn-primary">
                  去预览方案
                </Link>
              </div>
            )}

            <div ref={bottomRef} />
          </div>
        )}
      </div>

      <form
        className={styles.composer}
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <input
          className="input"
          placeholder={goalId ? '说说进展或调整…' : '先创建目标再来聊'}
          value={text}
          onChange={(e) => setText(e.target.value)}
          disabled={!goalId}
          aria-label="消息内容"
        />
        <button
          className={`${styles.sendBtn} btn btn-primary`}
          type="submit"
          disabled={sending || !text.trim() || !goalId}
          aria-label="发送"
        >
          <SendOutlined />
        </button>
      </form>
    </div>
  );
}
