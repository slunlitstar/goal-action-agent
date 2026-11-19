import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { App as AntApp, Select, Spin } from 'antd';
import { SendOutlined } from '@ant-design/icons';
import { api, describeError, type ChatTurn, type Goal, type Message, type Task } from '../api';
import { useApp } from '../store/AppContext';
import { useResource } from '../lib/useResource';
import { PageHeader, SimulatedBadge } from '../components/widgets';
import { EmptyIllustration } from '../components/Illustrations';
import styles from './ChatPage.module.css';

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

  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [lastTurn, setLastTurn] = useState<ChatTurn | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const list = goals.data ?? [];
    if (!goalId && list.length > 0) {
      setGoalId((list.find((g) => g.status === 'active') ?? list[0]).id);
    }
  }, [goals.data, goalId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.data]);

  async function send() {
    const t = text.trim();
    if (!t || !goalId) return;
    setSending(true);
    setText('');
    try {
      const res = await run(
        api.sendMessage({ base_revision: revision, text: t, goal_id: goalId, task_id: taskId }),
      );
      setLastTurn(res.data);
      messages.reload();
    } catch (e) {
      message.error(describeError(e, '发送失败,请重试。'));
    } finally {
      setSending(false);
    }
  }

  async function confirmSuggestion(turn: ChatTurn) {
    const s = turn.feedback_suggestion;
    if (!s) return;
    try {
      await run(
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
      setLastTurn(null);
      poke();
      messages.reload();
    } catch (e) {
      message.error(describeError(e, '记录失败,请重试。'));
    }
  }

  const goalList = goals.data ?? [];
  const contextGoal: Goal | undefined = goalList.find((g) => g.id === goalId);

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
            onChange={(v) => setGoalId(v)}
            options={goalList.map((g) => ({ label: g.title, value: g.id }))}
          />
        </div>
      )}

      {taskId && (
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

      <div className={styles.chatWrap}>
        {messages.loading && (
          <div className="center-spin">
            <Spin />
          </div>
        )}

        {!messages.loading && (messages.data ?? []).length === 0 && (
          <div className="empty-box">
            <div className="ill">
              <EmptyIllustration kind="chat" />
            </div>
            <p>和我聊聊进度吧,比如「单元3做完了」或「今天太忙,顺延一下」。</p>
          </div>
        )}

        {(messages.data ?? []).length > 0 && (
          <div className={styles.messages}>
            {(messages.data ?? []).map((m) => (
              <div key={m.id} className={`${styles.bubble} ${m.role === 'user' ? styles.user : styles.assistant}`}>
                {m.content}
              </div>
            ))}

            {lastTurn?.clarification && !lastTurn.feedback_suggestion && (
              <div className={styles.clarify}>{lastTurn.clarification}</div>
            )}

            {lastTurn?.feedback_suggestion && (
              <div className={styles.actionCard}>
                <p className={styles.actionText}>
                  {lastTurn.clarification ?? '要不要把这个进展记下来?'}
                </p>
                <div className={styles.actionBtns}>
                  <button className="btn btn-primary" onClick={() => confirmSuggestion(lastTurn)}>
                    确认记录
                  </button>
                  <button className="btn btn-ghost" onClick={() => setLastTurn(null)}>
                    先不管
                  </button>
                </div>
              </div>
            )}

            {lastTurn?.proposal_id && !lastTurn.feedback_suggestion && (
              <div className={styles.actionCard}>
                <p className={styles.actionText}>{lastTurn.clarification ?? '调整方案已生成。'}</p>
                <Link viewTransition to={`/goals/${contextGoal?.id ?? ''}`} className="btn btn-primary">
                  去预览方案
                </Link>
              </div>
            )}

            {lastTurn?.availability_suggestion && lastTurn.availability_suggestion.length > 0 && (
              <div className={styles.clarify}>已按新的可用时间更新了排期建议。</div>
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
