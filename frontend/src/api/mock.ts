import type {
  AcceptInput,
  Ack,
  ApiEnvelope,
  AvailabilityPatch,
  CalendarData,
  CalendarDay,
  ChangeAction,
  ChangeRecord,
  ChatInput,
  ChatTurn,
  ClearInput,
  Dashboard,
  DayBudget,
  Experience,
  ExperienceCreate,
  ExperiencePatch,
  FeedbackInput,
  FeedbackRecord,
  FeedbackSuggestion,
  Goal,
  GoalCreate,
  GoalDetail,
  GoalPatch,
  Health,
  Message,
  Meta,
  ModelConfig,
  ModelConfigCreate,
  ModelConfigPatch,
  ModelTestResult,
  PlanProposal,
  ProposalGenerate,
  ProposalPatch,
  ProposalSummary,
  ReflectionCard,
  RejectInput,
  SessionState,
  SettingsPatch,
  Task,
  TaskChange,
  WorkspaceSettings,
} from './types';
import { ApiError } from './errors';
import type { Backend } from './contract';
import { addDays, newId, nowIso, toDateStr, parseDate } from './format';

const MOCK_PASSWORD = 'demo123';

/** 模拟后端:内存态、带 revision 校验、幂等与容量校验,行为对齐 openapi.json。 */
export class MockBackend implements Backend {
  readonly simulated = true;
  readonly serverToday = '2026-11-17';

  private authenticated = false;
  private revision = 6;

  private goals: Goal[] = [];
  private tasks: Task[] = [];
  private availability: DayBudget[] = [];
  private proposals: PlanProposal[] = [];
  private feedbacks: FeedbackRecord[] = [];
  private messages: Message[] = [];
  private changes: ChangeRecord[] = [];
  private experiences: Experience[] = [];
  private settings: WorkspaceSettings = {
    model_source: 'agentarts',
    custom_config_id: null,
    store_conversation_history: true,
    default_provider_ready: false,
    default_provider_simulated: true,
    timezone: 'Asia/Shanghai',
    workspace_mode: 'single_demo_workspace',
  };
  private modelConfigs: ModelConfig[] = [];

  constructor() {
    this.seed();
  }

  // ---- 内部工具 ----

  private meta(): Meta {
    return {
      request_id: newId(),
      revision: this.revision,
      provider: 'mock',
      simulated: true,
      server_time: nowIso(),
    };
  }

  private wrap<T>(data: T): ApiEnvelope<T> {
    return { data, meta: this.meta() };
  }

  private requireAuth(): void {
    if (!this.authenticated) {
      this.fail(401, 'UNAUTHENTICATED', '会话未解锁或已失效,请先解锁。');
    }
  }

  private checkRevision(base: number): void {
    if (base !== this.revision) {
      this.fail(409, 'REVISION_CONFLICT', '数据已被其他操作更新,请刷新后重试。', {
        current_revision: this.revision,
        provided_revision: base,
      });
    }
  }

  private fail(status: number, code: string, message: string, details?: Record<string, unknown>): never {
    throw new ApiError(status, { code, message, details });
  }

  private async latency(): Promise<void> {
    // 保持异步手感，但不拖慢转场：解锁后立刻能看到药丸动画。
    await new Promise((r) => setTimeout(r, 45 + Math.random() * 75));
  }

  private bump(): number {
    this.revision += 1;
    return this.revision;
  }

  private today(): string {
    return this.serverToday;
  }

  // ---- 种子数据(对应 examples.json 成功时序的最终态) ----

  private seed(): void {
    const goalId = '11111111-1111-4111-8111-111111111111';
    const goal: Goal = {
      id: goalId,
      title: '课程期末复习',
      description: '在期末考试前完成六门核心课程的复习,每天留出固定时间,按单元推进。',
      deadline: '2026-11-21',
      status: 'active',
      created_at: '2026-11-15T09:00:00+08:00',
      updated_at: '2026-11-17T10:00:00+08:00',
    };
    this.goals = [goal];

    const unit = (i: number): Task => ({
      id: `task-${i}`,
      goal_id: goalId,
      title: `复习单元${i}`,
      estimated_minutes: 30,
      remaining_minutes: 30,
      execution_status: 'todo',
      scheduled_date: '2026-11-16',
      required: true,
      notes: '',
    });

    const t1 = unit(1);
    const t2 = unit(2);
    const t3 = unit(3);
    const t4 = unit(4);
    const t5 = unit(5);
    const t6 = unit(6);

    t1.scheduled_date = '2026-11-16';
    t1.execution_status = 'done';
    t1.remaining_minutes = 0;
    t2.scheduled_date = '2026-11-17';
    t2.execution_status = 'partial';
    t2.remaining_minutes = 15;
    t3.scheduled_date = '2026-11-22'; // 因 11-18 预算为 0 被后移
    t4.scheduled_date = '2026-11-19';
    t5.scheduled_date = '2026-11-20';
    t6.scheduled_date = '2026-11-21';

    this.tasks = [t1, t2, t3, t4, t5, t6];

    this.availability = [
      { date: '2026-11-16', available_minutes: 60 },
      { date: '2026-11-17', available_minutes: 180 },
      { date: '2026-11-18', available_minutes: 0 },
      { date: '2026-11-19', available_minutes: 60 },
      { date: '2026-11-20', available_minutes: 60 },
      { date: '2026-11-21', available_minutes: 60 },
      { date: '2026-11-22', available_minutes: 60 },
    ];

    this.changes = [
      this.change(goalId, 'initial_plan_accepted', '确认初始计划,生成 6 个复习单元并排期。', 2, '2026-11-15T09:05:00+08:00'),
      this.change(goalId, 'feedback_saved', '复习单元1 标记为已完成。', 3, '2026-11-16T21:10:00+08:00'),
      this.change(goalId, 'budget_edited', '11-18 的可用时间调整为 0 分钟。', 4, '2026-11-16T21:12:00+08:00'),
      this.change(goalId, 'adjustment_accepted', '确认调整:复习单元3 顺延至 11-22。', 5, '2026-11-16T21:15:00+08:00'),
      this.change(goalId, 'feedback_saved', '复习单元2 部分完成,剩余 15 分钟。', 6, '2026-11-17T10:00:00+08:00'),
    ];

    this.feedbacks = [
      {
        id: 'fb-1',
        task_id: 'task-1',
        execution_status: 'done',
        remaining_minutes: 0,
        spent_minutes: 30,
        note: '',
        is_correction: false,
        created_at: '2026-11-16T21:10:00+08:00',
      },
      {
        id: 'fb-2',
        task_id: 'task-2',
        execution_status: 'partial',
        remaining_minutes: 15,
        spent_minutes: 15,
        note: '今天只复习了前一半',
        is_correction: false,
        created_at: '2026-11-17T10:00:00+08:00',
      },
    ];

    this.messages = [
      {
        id: 'msg-1',
        goal_id: goalId,
        role: 'assistant',
        content: '已把「课程期末复习」拆成 6 个复习单元,每天 1 个单元,预计 11-21 前完成。有变化随时告诉我。',
        created_at: '2026-11-15T09:05:00+08:00',
      },
      {
        id: 'msg-2',
        goal_id: goalId,
        role: 'user',
        content: '今天时间有点紧,单元2只复习了一半。',
        created_at: '2026-11-17T09:58:00+08:00',
      },
      {
        id: 'msg-3',
        goal_id: goalId,
        role: 'assistant',
        content: '收到,单元2 还剩 15 分钟,我先记下,稍后把剩余任务顺延,不会影响总进度。',
        created_at: '2026-11-17T10:00:00+08:00',
      },
    ];

    this.experiences = [
      {
        id: 'exp-1',
        goal_id: goalId,
        task_id: 'task-1',
        source: '任务反馈',
        situation: '连续多天有固定复习时间、任务单一时',
        fact: '复习单元1 在计划的 30 分钟内完成。',
        reason_hypothesis: '固定时间段 + 一次只做一件事更容易进入状态。',
        decision: '每天固定 30 分钟只推进一个单元。',
        observation: '连续 3 天按此法均按时完成,效率稳定。',
        observation_status: 'observed',
        enabled: true,
        created_at: '2026-11-16T21:10:00+08:00',
        updated_at: '2026-11-17T10:00:00+08:00',
      },
      {
        id: 'exp-2',
        goal_id: goalId,
        task_id: 'task-2',
        source: '复盘对话',
        situation: '当天时间被临时事务挤占时',
        fact: '复习单元2 只完成了前一半,剩余 15 分钟。',
        reason_hypothesis: '临时事务挤占,原时间估算偏紧。',
        decision: '下次先做完必须完成的单元,再找时间补剩余。',
        observation: '还没试过,等下次时间紧时验证。',
        observation_status: 'pending',
        enabled: true,
        created_at: '2026-11-17T10:00:00+08:00',
        updated_at: '2026-11-17T10:00:00+08:00',
      },
    ];
  }

  private change(goalId: string, action: ChangeAction, summary: string, revision: number, createdAt: string): ChangeRecord {
    return { id: newId(), goal_id: goalId, action, summary, revision, created_at: createdAt };
  }

  private nowChange(goalId: string, action: ChangeAction, summary: string, revision: number): ChangeRecord {
    return this.change(goalId, action, summary, revision, nowIso());
  }

  private toSummary(p: PlanProposal): ProposalSummary {
    return {
      id: p.id,
      goal_id: p.goal_id,
      kind: p.kind,
      status: p.status,
      base_revision: p.base_revision,
      summary: p.summary,
      can_accept: p.can_accept,
    };
  }

  private pendingProposals(goalId?: string): ProposalSummary[] {
    return this.proposals
      .filter((p) => p.status === 'pending' && (!goalId || p.goal_id === goalId))
      .map((p) => this.toSummary(p));
  }

  // ---- session ----

  async getSession(): Promise<ApiEnvelope<SessionState>> {
    await this.latency();
    return this.wrap({ authenticated: this.authenticated, authentication_required: true });
  }

  async createSession(password: string): Promise<ApiEnvelope<SessionState>> {
    await this.latency();
    if (password !== MOCK_PASSWORD) {
      this.fail(401, 'INVALID_PASSWORD', '口令不正确。');
    }
    this.authenticated = true;
    return this.wrap({ authenticated: true, authentication_required: true });
  }

  async deleteSession(): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.authenticated = false;
    return this.wrap({ ok: true, message: '已退出解锁。' });
  }

  async getHealth(): Promise<ApiEnvelope<Health>> {
    await this.latency();
    return this.wrap({ status: 'ok', version: 'mock-1.0.0' });
  }

  // ---- goals ----

  async getDashboard(): Promise<ApiEnvelope<Dashboard>> {
    await this.latency();
    this.requireAuth();
    const today = this.today();
    const data: Dashboard = {
      today,
      today_tasks: this.tasks.filter((t) => t.scheduled_date === today),
      goals: [...this.goals].sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1)),
      pending_proposals: this.pendingProposals(),
      default_provider_ready: this.settings.default_provider_ready,
      default_provider_simulated: this.settings.default_provider_simulated,
    };
    return this.wrap(data);
  }

  async listGoals(): Promise<ApiEnvelope<Goal[]>> {
    await this.latency();
    this.requireAuth();
    return this.wrap([...this.goals].sort((a, b) => (a.status === b.status ? 0 : a.status === 'active' ? -1 : 1)));
  }

  async createGoal(input: GoalCreate): Promise<ApiEnvelope<Goal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);

    // 单目标演示:新建目标时清空上一个目标及其任务,预算按开关替换或合并。
    const previous = this.goals[0];
    if (previous) {
      this.goals = [];
      this.tasks = this.tasks.filter((t) => t.goal_id !== previous.id);
      this.messages = this.messages.filter((m) => m.goal_id !== previous.id);
      this.changes = this.changes.filter((c) => c.goal_id !== previous.id);
      this.feedbacks = [];
    }

    if (input.replace_existing_budget) {
      this.availability = input.available_minutes_by_date.map((d) => ({ ...d }));
    } else {
      const map = new Map<string, number>(this.availability.map((d) => [d.date, d.available_minutes]));
      for (const d of input.available_minutes_by_date) map.set(d.date, d.available_minutes);
      this.availability = Array.from(map, ([date, available_minutes]) => ({ date, available_minutes })).sort();
    }

    const now = nowIso();
    const goal: Goal = {
      id: newId(),
      title: input.title.trim(),
      description: input.description.trim(),
      deadline: input.deadline,
      status: 'draft',
      created_at: now,
      updated_at: now,
    };
    this.goals.push(goal);
    this.bump();
    return this.wrap(goal);
  }

  async getGoal(goalId: string): Promise<ApiEnvelope<GoalDetail>> {
    await this.latency();
    this.requireAuth();
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) this.fail(404, 'GOAL_NOT_FOUND', '目标不存在。');
    const data: GoalDetail = {
      goal,
      tasks: this.tasks.filter((t) => t.goal_id === goalId),
      availability: this.availability.map((d) => ({ ...d })),
      pending_proposals: this.pendingProposals(goalId),
    };
    return this.wrap(data);
  }

  async patchGoal(goalId: string, input: GoalPatch): Promise<ApiEnvelope<GoalDetail>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) this.fail(404, 'GOAL_NOT_FOUND', '目标不存在。');
    if (input.title !== undefined) goal.title = input.title.trim();
    if (input.description !== undefined) goal.description = input.description.trim();
    if (input.deadline !== undefined) goal.deadline = input.deadline;
    goal.updated_at = nowIso();
    this.changes.unshift(this.nowChange(goalId, 'goal_edited', '目标信息已更新。', this.revision + 1));
    this.bump();
    return this.wrap({
      goal,
      tasks: this.tasks.filter((t) => t.goal_id === goalId),
      availability: this.availability.map((d) => ({ ...d })),
      pending_proposals: this.pendingProposals(goalId),
    });
  }

  async patchAvailability(input: AvailabilityPatch): Promise<ApiEnvelope<DayBudget[]>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const map = new Map<string, number>(this.availability.map((d) => [d.date, d.available_minutes]));
    for (const d of input.days) map.set(d.date, d.available_minutes);
    this.availability = Array.from(map, ([date, available_minutes]) => ({ date, available_minutes })).sort();
    const goal = this.goals[0];
    if (goal) this.changes.unshift(this.nowChange(goal.id, 'budget_edited', '可用时间预算已调整。', this.revision + 1));
    this.bump();
    return this.wrap(this.availability.map((d) => ({ ...d })));
  }

  // ---- 规划:初始/调整草案 ----

  private initialTaskNames(title: string, count: number): string[] {
    if (/复习|单元|课程|考试|背|单词|题目/.test(title)) {
      return Array.from({ length: count }, (_, i) => `复习单元${i + 1}`);
    }
    const names = ['准备与拆解'];
    for (let i = 1; i <= Math.max(1, count - 2); i++) names.push(`推进 · 第${i}部分`);
    names.push('收尾与复查');
    return names.slice(0, count);
  }

  private sortDays(days: DayBudget[]): DayBudget[] {
    return [...days].sort((a, b) => a.date.localeCompare(b.date));
  }

  /** 把任务按每日预算贪心排期,返回排好后的任务副本与冲突说明。 */
  private schedule(tasks: Task[], days: DayBudget[]): { scheduled: Task[]; conflicts: string[] } {
    const budget = new Map(this.sortDays(days).map((d) => [d.date, d.available_minutes]));
    const scheduled = tasks.map((t) => ({ ...t }));
    const used = new Map<string, number>();
    const conflicts: string[] = [];
    const dates = this.sortDays(days).map((d) => d.date);

    for (const t of scheduled) {
      if (t.execution_status === 'done') continue;
      let placed = false;
      for (const date of dates) {
        const cap = budget.get(date) ?? 0;
        const u = used.get(date) ?? 0;
        if (u + t.remaining_minutes <= cap) {
          t.scheduled_date = date;
          used.set(date, u + t.remaining_minutes);
          placed = true;
          break;
        }
      }
      if (!placed) {
        t.scheduled_date = null;
        conflicts.push(`「${t.title}」无法在 ${dates[dates.length - 1]} 前排入,可用时间不足。`);
      }
    }
    return { scheduled, conflicts };
  }

  private capacityOf(tasks: Task[], days: DayBudget[]) {
    const required = tasks.filter((t) => t.execution_status !== 'done').reduce((s, t) => s + t.remaining_minutes, 0);
    const available = days.reduce((s, d) => s + d.available_minutes, 0);
    const deficit = Math.max(0, required - available);
    const conflicts = this.schedule(tasks, days).conflicts.map((message) => ({ code: 'DAILY_CAPACITY_EXCEEDED', message, task_ids: [] }));
    return { required_remaining_minutes: required, available_minutes: available, deficit_minutes: deficit, conflicts };
  }

  private buildInitialProposal(goal: Goal, baseRevision: number): PlanProposal {
    const days = this.sortDays(
      this.availability.filter((d) => d.date >= this.today() && d.date <= goal.deadline),
    );
    if (days.length === 0) {
      this.fail(422, 'NO_AVAILABILITY', '没有可用的时间预算,请先填写每日可用时间。');
    }
    const total = days.reduce((s, d) => s + d.available_minutes, 0);

    // 按天切块:每天 45 分钟左右的块,块内时长正好吃满当天预算,
    // 这样排期一定放得下,不会出现"总量够但拼不进去"的假冲突。
    const chunks: { date: string; minutes: number }[] = [];
    for (const d of days.slice(0, 12)) {
      if (d.available_minutes <= 0) continue;
      const parts = Math.max(1, Math.round(d.available_minutes / 45));
      const each = Math.floor(d.available_minutes / parts);
      for (let i = 0; i < parts; i += 1) {
        chunks.push({
          date: d.date,
          minutes: i === parts - 1 ? d.available_minutes - each * (parts - 1) : each,
        });
      }
    }
    if (chunks.length === 0) {
      this.fail(422, 'NO_AVAILABILITY', '可用时间都是 0,先填一个每天能用的时长。');
    }

    const names = this.initialTaskNames(goal.title, chunks.length);
    const drafts: Task[] = names.map((title, i) => ({
      id: `draft-${i}-${newId().slice(0, 8)}`,
      goal_id: goal.id,
      title,
      estimated_minutes: chunks[i].minutes,
      remaining_minutes: chunks[i].minutes,
      execution_status: 'todo' as const,
      scheduled_date: chunks[i].date,
      required: true,
      notes: '',
    }));

    const changes: TaskChange[] = drafts.map((after) => ({
      operation: 'create' as const,
      task_id: after.id,
      before: null,
      after,
      reason: '按每日可用时间拆分并排期。',
    }));
    const requiredMinutes = drafts.reduce((s, t) => s + t.estimated_minutes, 0);
    const capacity = {
      required_remaining_minutes: requiredMinutes,
      available_minutes: total,
      deficit_minutes: Math.max(0, requiredMinutes - total),
      conflicts: [],
    };

    return {
      id: newId(),
      goal_id: goal.id,
      kind: 'initial',
      status: 'pending',
      base_revision: baseRevision,
      summary: `计划把「${goal.title}」拆成 ${drafts.length} 个任务,合计约 ${requiredMinutes} 分钟,在 ${goal.deadline} 前完成。`,
      can_accept: true,
      outcome: 'feasible',
      reasons: ['每个任务都不超过当天的可用时间,可以按这个节奏推进。'],
      changes,
      capacity,
      provider: 'mock',
      created_at: nowIso(),
      applied_revision: null,
    };
  }

  private buildAdjustProposal(goal: Goal, baseRevision: number): PlanProposal {
    const goalTasks = this.tasks.filter((t) => t.goal_id === goal.id);
    const days = this.sortDays(
      this.availability.filter((d) => d.date >= this.today() && d.date <= goal.deadline),
    );
    const active = goalTasks.filter((t) => t.execution_status !== 'done');
    const { scheduled } = this.schedule(active, days);

    const beforeMap = new Map(goalTasks.map((t) => [t.id, t]));
    const changes: TaskChange[] = scheduled
      .filter((after) => {
        const before = beforeMap.get(after.id);
        return before && before.scheduled_date !== after.scheduled_date;
      })
      .map((after) => {
        const before = beforeMap.get(after.id)!;
        return {
          operation: 'update' as const,
          task_id: after.id,
          before,
          after,
          reason:
            after.scheduled_date === null
              ? '可用时间不足,暂时无法排期。'
              : `顺延至 ${after.scheduled_date} 以避开预算冲突。`,
        };
      });

    const capacity = this.capacityOf(active, days);
    const feasible = capacity.deficit_minutes === 0 && capacity.conflicts.length === 0;

    return {
      id: newId(),
      goal_id: goal.id,
      kind: 'adjust',
      status: 'pending',
      base_revision: baseRevision,
      summary: feasible
        ? `调整后仍有 ${capacity.available_minutes} 分钟预算,${changes.length} 个任务将顺延。`
        : `调整后仍缺 ${capacity.deficit_minutes} 分钟,需要压缩范围或增加可用时间。`,
      can_accept: feasible,
      outcome: feasible ? 'feasible' : 'infeasible',
      reasons: feasible
        ? ['调整后的排期均在每日预算内。']
        : capacity.conflicts.length
          ? capacity.conflicts.map((c) => c.message)
          : [`总可用时间比剩余任务少 ${capacity.deficit_minutes} 分钟。`],
      changes,
      capacity,
      provider: 'mock',
      created_at: nowIso(),
      applied_revision: null,
    };
  }

  async generateProposal(goalId: string, input: ProposalGenerate): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) this.fail(404, 'GOAL_NOT_FOUND', '目标不存在。');
    const proposal = input.kind === 'initial'
      ? this.buildInitialProposal(goal, input.base_revision)
      : this.buildAdjustProposal(goal, input.base_revision);
    this.proposals.unshift(proposal);
    return this.wrap(proposal);
  }

  async getProposal(proposalId: string): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    const p = this.proposals.find((x) => x.id === proposalId);
    if (!p) this.fail(404, 'PROPOSAL_NOT_FOUND', '草案不存在。');
    return this.wrap(p);
  }

  async patchProposal(proposalId: string, input: ProposalPatch): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const p = this.proposals.find((x) => x.id === proposalId);
    if (!p) this.fail(404, 'PROPOSAL_NOT_FOUND', '草案不存在。');
    if (input.initial_tasks && p.kind === 'initial') {
      const days = this.sortDays(this.availability.filter((d) => d.date >= this.today()));
      const drafts: Task[] = input.initial_tasks.map((d, i) => ({
        id: `draft-${i}-${newId().slice(0, 8)}`,
        goal_id: p.goal_id,
        title: d.title,
        estimated_minutes: d.estimated_minutes,
        remaining_minutes: d.estimated_minutes,
        execution_status: 'todo' as const,
        scheduled_date: d.scheduled_date,
        required: d.required,
        notes: d.notes,
      }));
      const { scheduled, conflicts } = this.schedule(drafts, days);
      p.changes = scheduled.map((after) => ({ operation: 'create' as const, task_id: after.id, before: null, after, reason: '按修改后的任务拆分。' }));
      const required = scheduled.reduce((s, t) => s + t.remaining_minutes, 0);
      const available = days.reduce((s, d) => s + d.available_minutes, 0);
      p.capacity = {
        required_remaining_minutes: required,
        available_minutes: available,
        deficit_minutes: Math.max(0, required - available),
        conflicts: conflicts.map((message) => ({ code: 'DAILY_CAPACITY_EXCEEDED', message, task_ids: [] })),
      };
      p.can_accept = conflicts.length === 0;
      p.outcome = conflicts.length === 0 ? 'feasible' : 'infeasible';
      p.reasons = conflicts.length ? conflicts : ['每个任务都不超过当天的可用时间,可以按这个节奏推进。'];
      const goal = this.goals.find((g) => g.id === p.goal_id);
      p.summary = `计划把「${goal?.title ?? '目标'}」拆成 ${scheduled.length} 个任务,合计约 ${required} 分钟,在 ${goal?.deadline ?? ''} 前完成。`;
    }
    return this.wrap(p);
  }

  async acceptProposal(proposalId: string, input: AcceptInput): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const p = this.proposals.find((x) => x.id === proposalId);
    if (!p) this.fail(404, 'PROPOSAL_NOT_FOUND', '草案不存在。');
    if (p.status !== 'pending') this.fail(409, 'PROPOSAL_NOT_PENDING', '草案已处理,不能重复确认。');
    if (!p.can_accept) this.fail(422, 'PROPOSAL_INFEASIBLE', '该草案容量不足,无法确认。');

    if (p.kind === 'initial') {
      const goal = this.goals.find((g) => g.id === p.goal_id);
      if (goal) goal.status = 'active';
      for (const c of p.changes) {
        if (c.operation === 'create') {
          this.tasks.push({ ...c.after, id: newId() });
        }
      }
      this.changes.unshift(
        this.nowChange(p.goal_id, 'initial_plan_accepted', `确认初始计划,生成 ${p.changes.length} 个任务。`, this.revision + 1),
      );
    } else {
      for (const c of p.changes) {
        if (c.operation === 'update') {
          const t = this.tasks.find((x) => x.id === c.task_id);
          if (t) t.scheduled_date = c.after.scheduled_date;
        }
      }
      this.changes.unshift(
        this.nowChange(p.goal_id, 'adjustment_accepted', `确认调整,${p.changes.length} 个任务已顺延。`, this.revision + 1),
      );
    }

    p.status = 'accepted';
    p.applied_revision = this.revision + 1;
    this.bump();
    return this.wrap(p);
  }

  async rejectProposal(proposalId: string, _input: RejectInput): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    const p = this.proposals.find((x) => x.id === proposalId);
    if (!p) this.fail(404, 'PROPOSAL_NOT_FOUND', '草案不存在。');
    if (p.status !== 'pending') this.fail(409, 'PROPOSAL_NOT_PENDING', '草案已处理。');
    p.status = 'rejected';
    return this.wrap(p);
  }

  async saveFeedback(taskId: string, input: FeedbackInput): Promise<ApiEnvelope<FeedbackRecord>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) this.fail(404, 'TASK_NOT_FOUND', '任务不存在。');

    if (input.execution_status === 'partial' && !(input.remaining_minutes != null && input.remaining_minutes > 0)) {
      this.fail(422, 'PARTIAL_NEEDS_REMAINING', '「部分完成」必须填写剩余分钟数(大于 0)。');
    }
    task.execution_status = input.execution_status;
    if (input.execution_status === 'done') task.remaining_minutes = 0;
    else if (input.remaining_minutes != null) task.remaining_minutes = input.remaining_minutes;

    const record: FeedbackRecord = {
      id: newId(),
      task_id: taskId,
      execution_status: input.execution_status,
      remaining_minutes: input.remaining_minutes ?? null,
      spent_minutes: input.spent_minutes ?? null,
      note: input.note ?? '',
      is_correction: input.is_correction,
      created_at: nowIso(),
    };
    this.feedbacks.unshift(record);
    this.changes.unshift(this.nowChange(task.goal_id, 'feedback_saved', `「${task.title}」已更新状态。`, this.revision + 1));
    this.bump();
    return this.wrap(record);
  }

  // ---- chat ----

  async listMessages(goalId: string): Promise<ApiEnvelope<Message[]> & { store_conversation_history: boolean }> {
    await this.latency();
    this.requireAuth();
    return {
      ...this.wrap(this.messages.filter((m) => m.goal_id === goalId)),
      store_conversation_history: this.settings.store_conversation_history,
    };
  }

  async sendMessage(input: ChatInput): Promise<ApiEnvelope<ChatTurn>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);

    const goal = input.goal_id ? this.goals.find((g) => g.id === input.goal_id) : this.goals[0];
    if (!goal) this.fail(404, 'GOAL_NOT_FOUND', '目标不存在。');
    const goalId = goal.id;

    const userMsg: Message = { id: newId(), goal_id: goalId, role: 'user', content: input.text, created_at: nowIso() };
    this.messages.push(userMsg);

    const text = input.text;
    let reply = '';
    let clarification: string | null = null;
    let feedbackSuggestion: FeedbackSuggestion | null = null;
    let proposalId: string | null = null;
    let reflectionCard: ReflectionCard | null = null;
    const availabilitySuggestion: DayBudget[] = [];

    const contextTask = input.task_id ? this.tasks.find((t) => t.id === input.task_id) : undefined;
    const firstOpenTask = this.tasks.find((t) => t.goal_id === goalId && t.execution_status !== 'done');

    if (/完成|做完|搞定|finish|done/i.test(text)) {
      const target = contextTask ?? firstOpenTask;
      if (target) {
        feedbackSuggestion = {
          task_id: target.id,
          execution_status: 'done',
          remaining_minutes: 0,
          spent_minutes: target.remaining_minutes > 0 ? target.remaining_minutes : null,
          note: '',
          needs_clarification: false,
        };
        reply = `「${target.title}」记为已完成。确认后我会同步更新剩余进度。`;
        reflectionCard = {
          task_id: target.id,
          fact: `「${target.title}」在计划时间内完成。`,
          reason_hypothesis: '固定时间段 + 一次只做一件事更容易进入状态。',
          decision: '继续保持每天固定时间、只推进一个单元。',
        };
      } else {
        reply = '当前没有待推进的任务了,可以新建一个目标开始。';
      }
    } else if (/受阻|卡住|做不了|blocked|太忙|没时间|推迟|改期|顺延|忙/.test(text)) {
      const target = contextTask ?? firstOpenTask;
      if (target) {
        feedbackSuggestion = {
          task_id: target.id,
          execution_status: /没时间|推迟|改期|顺延|忙/.test(text) ? 'partial' : 'blocked',
          remaining_minutes: target.remaining_minutes > 0 ? target.remaining_minutes : null,
          spent_minutes: null,
          note: '',
          needs_clarification: true,
        };
        reply = '我先记下这个变化,重新排一下剩余任务,生成一份调整方案给你预览。';
        reflectionCard = {
          task_id: target.id,
          fact: `「${target.title}」被卡住或需要顺延。`,
          reason_hypothesis: /没时间|推迟|改期|顺延|忙/.test(text)
            ? '时间被临时事务挤占。'
            : '任务比预期更花时间。',
          decision: '下次预留缓冲时间,先做必须完成的单元。',
        };
      } else {
        reply = '好的,我先看看整体进度。';
      }
      const adjust = this.buildAdjustProposal(goal, input.base_revision);
      this.proposals.unshift(adjust);
      proposalId = adjust.id;
      clarification = adjust.can_accept ? '调整方案已生成,可在目标页预览并确认。' : '调整后时间仍不够,建议增加可用时间或缩小范围。';
    } else if (/只有|没空|腾不出|加班|可用时间/.test(text)) {
      // 只给建议,不落库:用户确认前不能改正式预算
      const todayStr = this.today();
      availabilitySuggestion.push(
        { date: addDays(todayStr, 1), available_minutes: 30 },
        { date: addDays(todayStr, 2), available_minutes: 0 },
      );
      reply = '听起来这两天的可用时间变了。我按「明天 30 分钟、后天 0 分钟」记了两个候选,确认后我再保存。';
    } else if (/今天|时间|预算|能.*吗|来得及/.test(text)) {
      const open = this.tasks.filter((t) => t.goal_id === goalId && t.execution_status !== 'done');
      const remaining = open.reduce((s, t) => s + t.remaining_minutes, 0);
      const available = this.availability.filter((d) => d.date >= this.today()).reduce((s, d) => s + d.available_minutes, 0);
      reply = `从今天到 ${goal.deadline} 还有 ${available} 分钟可用,剩余任务约 ${remaining} 分钟。${remaining <= available ? '时间上是够的,按当前节奏推进即可。' : '时间偏紧,建议增加每日可用时间或缩小范围。'}`;
    } else {
      reply = '收到。你可以告诉我某件事完成了、被卡住了,或者想调整这几天的可用时间,我会据此更新计划。';
    }

    const assistantMsg: Message = { id: newId(), goal_id: goalId, role: 'assistant', content: reply, created_at: nowIso() };
    this.messages.push(assistantMsg);

    return this.wrap({
      reply,
      clarification,
      feedback_suggestion: feedbackSuggestion,
      availability_suggestion: availabilitySuggestion,
      proposal_id: proposalId,
      history_stored: this.settings.store_conversation_history,
      reflection_card: reflectionCard,
    });
  }

  // ---- calendar & changes ----

  async getCalendar(goalId: string, from: string, to: string): Promise<ApiEnvelope<CalendarData>> {
    await this.latency();
    this.requireAuth();
    const span = Math.round((parseDate(to).getTime() - parseDate(from).getTime()) / 86400000);
    if (span > 62) this.fail(422, 'CALENDAR_RANGE_TOO_LARGE', '日历范围最长 62 天。');

    const days: CalendarDay[] = [];
    const budget = new Map(this.availability.map((d) => [d.date, d.available_minutes]));
    let cursor = from;
    const end = parseDate(to).getTime();
    while (parseDate(cursor).getTime() <= end) {
      const dayTasks = this.tasks.filter((t) => t.goal_id === goalId && t.scheduled_date === cursor);
      const planned = dayTasks.filter((t) => t.execution_status !== 'done').reduce((s, t) => s + t.remaining_minutes, 0);
      const available = budget.get(cursor) ?? 0;
      days.push({
        date: cursor,
        available_minutes: available,
        workspace_planned_remaining_minutes: planned,
        tasks: dayTasks,
        has_capacity_conflict: planned > available,
      });
      cursor = addDays(cursor, 1);
    }

    const unscheduled = this.tasks.filter((t) => t.goal_id === goalId && t.scheduled_date === null);
    return this.wrap({ from, to, goal_id: goalId, days, unscheduled_tasks: unscheduled });
  }

  async listChanges(goalId: string): Promise<ApiEnvelope<ChangeRecord[]>> {
    await this.latency();
    this.requireAuth();
    return this.wrap(this.changes.filter((c) => c.goal_id === goalId));
  }

  // ---- settings & model configs ----

  async getSettings(): Promise<ApiEnvelope<WorkspaceSettings>> {
    await this.latency();
    this.requireAuth();
    return this.wrap({ ...this.settings });
  }

  async patchSettings(input: SettingsPatch): Promise<ApiEnvelope<WorkspaceSettings>> {
    await this.latency();
    this.requireAuth();
    if (input.model_source !== undefined) this.settings.model_source = input.model_source;
    if (input.custom_config_id !== undefined) this.settings.custom_config_id = input.custom_config_id;
    if (input.store_conversation_history !== undefined) this.settings.store_conversation_history = input.store_conversation_history;
    return this.wrap({ ...this.settings });
  }

  async listModelConfigs(): Promise<ApiEnvelope<ModelConfig[]>> {
    await this.latency();
    this.requireAuth();
    return this.wrap(this.modelConfigs.map((c) => ({ ...c })));
  }

  async createModelConfig(input: ModelConfigCreate): Promise<ApiEnvelope<ModelConfig>> {
    await this.latency();
    this.requireAuth();
    const now = nowIso();
    const cfg: ModelConfig = {
      id: newId(),
      name: input.name.trim(),
      base_url: input.base_url.trim(),
      model: input.model.trim(),
      has_api_key: Boolean(input.api_key),
      key_hint: input.api_key ? '已保存(仅后端持有)' : '',
      last_test_status: 'never',
      last_tested_at: null,
      last_test_error: null,
      created_at: now,
      updated_at: now,
    };
    this.modelConfigs.push(cfg);
    return this.wrap({ ...cfg });
  }

  async patchModelConfig(configId: string, input: ModelConfigPatch): Promise<ApiEnvelope<ModelConfig>> {
    await this.latency();
    this.requireAuth();
    const cfg = this.modelConfigs.find((c) => c.id === configId);
    if (!cfg) this.fail(404, 'MODEL_CONFIG_NOT_FOUND', '模型配置不存在。');
    if (input.name !== undefined) cfg.name = input.name.trim();
    if (input.base_url !== undefined) cfg.base_url = input.base_url.trim();
    if (input.model !== undefined) cfg.model = input.model.trim();
    if (input.api_key !== undefined && input.api_key !== '') {
      cfg.has_api_key = true;
      cfg.key_hint = '已保存(仅后端持有)';
    }
    cfg.updated_at = nowIso();
    return this.wrap({ ...cfg });
  }

  async deleteModelConfig(configId: string): Promise<ApiEnvelope<WorkspaceSettings>> {
    await this.latency();
    this.requireAuth();
    this.modelConfigs = this.modelConfigs.filter((c) => c.id !== configId);
    if (this.settings.custom_config_id === configId) this.settings.custom_config_id = null;
    return this.wrap(this.settings);
  }

  async testModelConfig(configId: string): Promise<ApiEnvelope<ModelTestResult>> {
    await this.latency();
    this.requireAuth();
    const cfg = this.modelConfigs.find((c) => c.id === configId);
    if (!cfg) this.fail(404, 'MODEL_CONFIG_NOT_FOUND', '模型配置不存在。');
    const ok = /^https?:\/\//.test(cfg.base_url) && cfg.model.length > 0;
    cfg.last_test_status = ok ? 'passed' : 'failed';
    cfg.last_tested_at = nowIso();
    cfg.last_test_error = ok ? null : 'base_url 不是合法的 http(s) 地址。';
    return this.wrap({
      config_id: cfg.id,
      status: ok ? 'passed' : 'failed',
      message: ok ? '连接成功,模型可用。' : '连接失败:请检查 base_url 与 model。',
      latency_ms: 120,
      tested_at: cfg.last_tested_at,
    });
  }

  // ---- experiences（草案契约，Mock 实现） ----
  // 经验是独立于计划修订号的数据域：创建/停用/删除不 bump revision，
  // 避免与对话内「确认记录」的版本校验互相干扰；更正走 base_revision 乐观锁。

  async listExperiences(goalId?: string | null): Promise<ApiEnvelope<Experience[]>> {
    await this.latency();
    this.requireAuth();
    const list = goalId ? this.experiences.filter((e) => e.goal_id === goalId) : this.experiences;
    return this.wrap(list.map((e) => ({ ...e })));
  }

  async getExperience(id: string): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    const exp = this.experiences.find((e) => e.id === id);
    if (!exp) this.fail(404, 'EXPERIENCE_NOT_FOUND', '经验不存在。');
    return this.wrap({ ...exp });
  }

  async createExperience(input: ExperienceCreate): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    const now = nowIso();
    const exp: Experience = {
      id: newId(),
      goal_id: input.goal_id,
      task_id: input.task_id,
      source: input.source,
      situation: input.situation,
      fact: input.fact,
      reason_hypothesis: input.reason_hypothesis,
      decision: input.decision,
      observation: input.observation ?? '',
      observation_status: input.observation_status,
      enabled: true,
      created_at: now,
      updated_at: now,
    };
    this.experiences.unshift(exp);
    return this.wrap({ ...exp });
  }

  async patchExperience(id: string, input: ExperiencePatch): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const exp = this.experiences.find((e) => e.id === id);
    if (!exp) this.fail(404, 'EXPERIENCE_NOT_FOUND', '经验不存在。');
    if (input.situation !== undefined) exp.situation = input.situation;
    if (input.fact !== undefined) exp.fact = input.fact;
    if (input.reason_hypothesis !== undefined) exp.reason_hypothesis = input.reason_hypothesis;
    if (input.decision !== undefined) exp.decision = input.decision;
    if (input.observation !== undefined) exp.observation = input.observation;
    if (input.observation_status !== undefined) exp.observation_status = input.observation_status;
    if (input.enabled !== undefined) exp.enabled = input.enabled;
    exp.updated_at = nowIso();
    return this.wrap({ ...exp });
  }

  async deleteExperience(id: string): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.requireAuth();
    const before = this.experiences.length;
    this.experiences = this.experiences.filter((e) => e.id !== id);
    if (this.experiences.length === before) this.fail(404, 'EXPERIENCE_NOT_FOUND', '经验不存在。');
    return this.wrap({ ok: true, message: '经验已删除。' });
  }

  // ---- workspace ----

  /** 与真实后端一致:导出结果没有 { data, meta } 信封。 */
  async exportWorkspace(): Promise<Record<string, unknown>> {
    await this.latency();
    this.requireAuth();
    return {
      schema_version: '1.0.0',
      exported_at: nowIso(),
      timezone: 'Asia/Shanghai',
      goals: this.goals,
      tasks: this.tasks,
      availability: this.availability,
      feedback: this.feedbacks,
      proposals: this.proposals,
      changes: this.changes,
      messages: this.messages,
      experiences: this.experiences,
      preferences: this.settings,
    };
  }

  async clearWorkspaceData(input: ClearInput): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    if (input.confirm_text.trim() !== '清除') {
      this.fail(422, 'CONFIRM_TEXT_MISMATCH', '确认文字不匹配,请输入“清除”。');
    }
    if (input.scope === 'conversations') {
      this.messages = [];
      this.bump();
      return this.wrap({ ok: true, message: '聊天记录已清空，目标与任务保留。' });
    }
    this.goals = [];
    this.tasks = [];
    this.availability = [];
    this.proposals = [];
    this.feedbacks = [];
    this.messages = [];
    this.changes = [];
    this.experiences = [];
    this.revision = 0;
    return this.wrap({ ok: true, message: '工作区数据已清空。' });
  }
}

/** 供 /unlock 页展示演示口令(仅 mock 模式)。 */
export const MOCK_PASSWORD_HINT = MOCK_PASSWORD;
export { toDateStr };
