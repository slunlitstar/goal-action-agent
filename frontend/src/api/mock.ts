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
  Capacity,
  ClearInput,
  Dashboard,
  DayBudget,
  Experience,
  ExperienceCreate,
  ExperiencePatch,
  ReviewInput,
  ReviewResponse,
  ObservationInput,
  FeedbackInput,
  FeedbackRecord,
  FeedbackSuggestion,
  Goal,
  GoalCreate,
  GoalDetail,
  GoalPatch,
  DeleteDraftInput,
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
  RejectInput,
  SessionState,
  SettingsPatch,
  Task,
  TaskChange,
  ValidationConflict,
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

    this.experiences = [];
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
    return this.wrap({ status: 'ok', version: 'mock-1.1.0' });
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

  async deleteDraft(goalId: string, input: DeleteDraftInput): Promise<ApiEnvelope<Ack>> {
    this.requireAuth(); this.checkRevision(input.base_revision);
    const goal=this.goals.find(g=>g.id===goalId);
    if(!goal) this.fail(404,'NOT_FOUND','草稿不存在。');
    if(input.confirm_delete!==true) this.fail(422,'VALIDATION_ERROR','请确认删除。');
    if(goal.status!=='draft'||this.tasks.some(t=>t.goal_id===goalId)||this.proposals.some(p=>p.goal_id===goalId&&p.status==='accepted'))
      this.fail(409,'DRAFT_DELETE_FORBIDDEN','已有正式计划，不能作为草稿删除。');
    this.goals=this.goals.filter(g=>g.id!==goalId);
    this.proposals=this.proposals.filter(p=>p.goal_id!==goalId);
    this.messages=this.messages.filter(m=>m.goal_id!==goalId);
    this.changes=this.changes.filter(c=>c.goal_id!==goalId);
    for(const exp of this.experiences) if(exp.goal_id===goalId) {
      exp.goal_id=null; exp.enabled=false; exp.lifecycle_status='inactive';
    }
    this.bump(); return this.wrap({ok:true,message:'草稿已删除，共享时间预算保留。'});
  }

  async createGoal(input: GoalCreate): Promise<ApiEnvelope<Goal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);

    // 多目标并存:与后端 create_goal 一致,新建目标不影响已有目标及其任务。
    // 每日预算是工作区共享的,按开关整体替换或逐日合并。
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
      if(t.remaining_minutes===null) { conflicts.push('剩余时间未知，请先澄清。'); continue; }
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
    const required = tasks.filter((t) => t.execution_status !== 'done').reduce((s, t) => s + (t.remaining_minutes??0), 0);
    const available = days.reduce((s, d) => s + d.available_minutes, 0);
    const deficit = Math.max(0, required - available);
    const conflicts = this.schedule(tasks, days).conflicts.map((message) => ({ code: 'DAILY_CAPACITY_EXCEEDED', message, task_ids: [] }));
    return { required_remaining_minutes: required, available_minutes: available, deficit_minutes: deficit, conflicts };
  }

  /** 按任务自带日期核对容量（不重排）:与后端 _assemble_payload 的口径一致。 */
  private capacityOfFixedDates(tasks: Task[], days: DayBudget[], goalId: string): Capacity {
    const budget = new Map(days.map((d) => [d.date, d.available_minutes]));
    // 其他目标在该日的确定占用（本目标待重排,先释放）
    const occupancy = new Map<string, number>();
    for (const t of this.tasks) {
      if (t.goal_id === goalId || t.execution_status === 'done') continue;
      if (!t.scheduled_date || t.remaining_minutes === null) continue;
      occupancy.set(t.scheduled_date, (occupancy.get(t.scheduled_date) ?? 0) + t.remaining_minutes);
    }

    const load = new Map<string, number>();
    const conflicts: ValidationConflict[] = [];
    for (const t of tasks) {
      const minutes = t.remaining_minutes ?? t.estimated_minutes;
      if (!t.scheduled_date) continue;
      if (!budget.has(t.scheduled_date)) {
        conflicts.push({
          code: 'DATE_OUT_OF_RANGE',
          message: `日期 ${t.scheduled_date} 超出当前日期到截止日的范围。`,
          task_ids: [t.id],
          date: t.scheduled_date,
        });
        continue;
      }
      load.set(t.scheduled_date, (load.get(t.scheduled_date) ?? 0) + minutes);
    }
    for (const [date, minutes] of load) {
      const cap = budget.get(date) ?? 0;
      const used = occupancy.get(date) ?? 0;
      if (minutes + used > cap) {
        conflicts.push({
          code: 'DAILY_CAPACITY_EXCEEDED',
          message: `日期 ${date} 排期 ${minutes + used} 分钟,超过预算 ${cap} 分钟。`,
          task_ids: tasks.filter((t) => t.scheduled_date === date).map((t) => t.id),
          date,
        });
      }
    }

    const required = tasks.reduce((s, t) => s + (t.remaining_minutes ?? t.estimated_minutes), 0);
    const available = [...budget.entries()].reduce(
      (s, [date, cap]) => s + Math.max(0, cap - (occupancy.get(date) ?? 0)),
      0,
    );
    return {
      required_remaining_minutes: required,
      available_minutes: available,
      deficit_minutes: Math.max(0, required - available),
      conflicts,
    };
  }

  /** 调整草案:在现有未完成任务上套用日期覆盖后核对容量。 */
  private adjustCapacityOf(
    overrides: Map<string, string | null>,
    days: DayBudget[],
    goalId: string,
  ): Capacity {
    const shifted = this.tasks
      .filter((t) => t.goal_id === goalId && t.execution_status !== 'done')
      .map((t) => (overrides.has(t.id) ? { ...t, scheduled_date: overrides.get(t.id) ?? null } : t));
    const capacity = this.capacityOfFixedDates(shifted, days, goalId);
    const missing = shifted.filter((t) => !t.scheduled_date);
    if (missing.length) {
      capacity.conflicts = [
        ...capacity.conflicts,
        {
          code: 'UNSCHEDULED_TASK',
          message: `有 ${missing.length} 个任务还没有安排日期。`,
          task_ids: missing.map((t) => t.id),
        },
      ];
    }
    return capacity;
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
    if (p.status !== 'pending') this.fail(409, 'PROPOSAL_NOT_PENDING', '草案已处理，无法编辑。');
    const goal = this.goals.find((g) => g.id === p.goal_id);
    if (!goal) this.fail(404, 'GOAL_NOT_FOUND', '目标不存在。');
    const days = this.sortDays(
      this.availability.filter((d) => d.date >= this.today() && d.date <= goal.deadline),
    );

    if (p.kind === 'initial') {
      if (!input.initial_tasks || input.adjustments) {
        this.fail(
          422,
          'VALIDATION_ERROR',
          'initial 草案仅接受 initial_tasks，且不可同时提供 adjustments。',
        );
      }
      if (input.initial_tasks.some((d) => !d.scheduled_date)) {
        this.fail(422, 'VALIDATION_ERROR', '请为每个初始候选任务填写安排日期，原候选未修改。');
      }
      const drafts: Task[] = input.initial_tasks.map((d, i) => ({
        id: `draft-${i}-${newId().slice(0, 8)}`,
        goal_id: p.goal_id,
        title: d.title.trim(),
        estimated_minutes: d.estimated_minutes,
        remaining_minutes: d.estimated_minutes,
        execution_status: 'todo' as const,
        scheduled_date: d.scheduled_date,
        required: d.required,
        notes: d.notes,
      }));
      // 用户手改的日期要保留：这里只按给定日期核对容量，不重新贪心排期，
      // 与后端 _assemble_payload 的口径一致。
      const capacity = this.capacityOfFixedDates(drafts, days, p.goal_id);
      p.changes = drafts.map((after) => ({
        operation: 'create' as const,
        task_id: after.id,
        before: null,
        after,
        reason: '按修改后的任务拆分。',
      }));
      p.capacity = capacity;
      p.can_accept =
        drafts.length > 0 && capacity.deficit_minutes === 0 && capacity.conflicts.length === 0;
      p.outcome = p.can_accept ? 'feasible' : 'infeasible';
      p.reasons = capacity.conflicts.length
        ? capacity.conflicts.map((c) => c.message)
        : ['每个任务都不超过当天的可用时间,可以按这个节奏推进。'];
      p.summary = `计划把「${goal.title}」拆成 ${drafts.length} 个任务,合计约 ${capacity.required_remaining_minutes} 分钟,在 ${goal.deadline} 前完成。`;
    } else {
      if (!input.adjustments || input.initial_tasks) {
        this.fail(
          422,
          'VALIDATION_ERROR',
          'adjust 草案仅接受 adjustments，且不可同时提供 initial_tasks。',
        );
      }
      const changes: TaskChange[] = [];
      const overrides = new Map<string, string | null>();
      for (const adjustment of input.adjustments) {
        const before = this.tasks.find((t) => t.id === adjustment.task_id);
        if (!before || before.goal_id !== p.goal_id) {
          this.fail(404, 'TASK_NOT_FOUND', '调整任务不存在。');
        }
        if (before.execution_status === 'done') {
          this.fail(409, 'DONE_PROTECTED', '不能调整已完成任务。');
        }
        changes.push({
          operation: 'update' as const,
          task_id: before.id,
          before,
          after: { ...before, scheduled_date: adjustment.scheduled_date },
          reason: '调整排期',
        });
        overrides.set(before.id, adjustment.scheduled_date);
      }
      const capacity = this.adjustCapacityOf(overrides, days, p.goal_id);
      p.changes = changes;
      p.capacity = capacity;
      p.can_accept = capacity.conflicts.length === 0;
      p.outcome = p.can_accept ? 'feasible' : 'infeasible';
      p.reasons = capacity.conflicts.length
        ? capacity.conflicts.map((c) => c.message)
        : ['调整后的排期均在每日预算内。'];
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
    await this.latency(); this.requireAuth(); this.checkRevision(input.base_revision);
    const task = this.tasks.find(t => t.goal_id === input.goal_id && t.id === input.task_id);
    const remaining = input.text.match(/剩\s*(\d+)\s*分钟/);
    const done = /完成|做完/.test(input.text) && !/没|未/.test(input.text);
    const feedback: FeedbackSuggestion | null = task && (remaining || done) ? {
      task_id: task.id, execution_status: remaining ? 'partial' : 'done',
      remaining_minutes: remaining ? Number(remaining[1]) : 0, spent_minutes: null,
      note: input.text, needs_clarification: false,
    } : null;
    const tomorrow = /明天/.test(input.text);
    const days = /没时间|没空/.test(input.text) ? [{
      date: tomorrow ? addDays(this.today(), 1) : this.today(), available_minutes: 0,
    }] : [];
    const reply = feedback || days.length ? '已整理待确认建议，确认后才保存。' : '你好，想聊什么都可以。';
    if (this.settings.store_conversation_history) this.messages.push(
      {id:newId(), goal_id:input.goal_id!, role:'user', content:input.text, created_at:nowIso()},
      {id:newId(), goal_id:input.goal_id!, role:'assistant', content:reply, created_at:nowIso()});
    return this.wrap({reply, clarification:null, feedback_suggestion:feedback,
      availability_suggestion:days, proposal_id:null, history_stored:this.settings.store_conversation_history});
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
      const planned = dayTasks.filter((t) => t.execution_status !== 'done').reduce((s, t) => s + (t.remaining_minutes??0), 0);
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

  async listExperiences(goalId?: string | null): Promise<ApiEnvelope<Experience[]>> {
    this.requireAuth();
    return this.wrap(this.experiences.filter(e => !goalId || e.goal_id === goalId));
  }
  async getExperience(id: string): Promise<ApiEnvelope<Experience>> {
    this.requireAuth();
    const exp = this.experiences.find(e=>e.id===id);
    if (!exp) this.fail(404,'NOT_FOUND','经验不存在。');
    return this.wrap(exp);
  }
  async createExperience(input: ExperienceCreate): Promise<ApiEnvelope<Experience>> {
    this.requireAuth(); this.checkRevision(input.base_revision);
    const {base_revision:_,confirm_save:__,...data}=input;
    const exp: Experience={...data,id:newId(), feedback_id:null,
      lifecycle_status:'confirmed',enabled:false,reference_count:0,hypothesis_status:'unverified',
      observed_at:null,created_at:nowIso(),updated_at:nowIso()};
    this.experiences.unshift(exp); this.bump();
    return this.wrap(exp);
  }
  async patchExperience(id:string,input:ExperiencePatch):Promise<ApiEnvelope<Experience>> {
    this.checkRevision(input.base_revision);
    const {data:exp}=await this.getExperience(id);
    const {base_revision:_,...data}=input; Object.assign(exp,data,{updated_at:nowIso()});
    if(exp.lifecycle_status==='inactive') exp.enabled=false;
    this.bump(); return this.wrap(exp);
  }
  async deleteExperience(id:string,baseRevision:number):Promise<ApiEnvelope<Ack>> {
    this.checkRevision(baseRevision); await this.getExperience(id);
    this.experiences=this.experiences.filter(e=>e.id!==id);this.bump();
    return this.wrap({ok:true,message:'经验已删除。'});
  }
  async addObservation(id:string,input:ObservationInput):Promise<ApiEnvelope<Experience>> {
    this.checkRevision(input.base_revision);
    const {data:exp}=await this.getExperience(id);
    exp.observations.push({statement:input.observation,source_refs:input.source_refs});
    exp.evidence_status='user_reported_observation'; exp.outcome=input.outcome;
    exp.observed_at=nowIso();this.bump();return this.wrap(exp);
  }
  async runReview(_goalId:string,input:ReviewInput):Promise<ApiEnvelope<ReviewResponse>> {
    this.requireAuth(); this.checkRevision(input.base_revision);
    return this.wrap({reply:'模拟复盘：请核对方法和适用情境。',questions:[],
      review:{facts:[],cause_hypotheses:[],trial:null,observations:[]},
      experience_suggestion:/整理|保存|经验/.test(input.text)?{
        title:'复盘方法',applicable_when:'与本次相似的情境',lesson:input.text,
        limitations:'尚需观察，不能证明长期效果。',evidence_status:'pending_observation',source_refs:['query']}:null,
      experience_references:[]});
  }

  // ---- workspace ----

  /** 与真实后端一致:导出结果没有 { data, meta } 信封。 */
  async exportWorkspace(): Promise<Record<string, unknown>> {
    await this.latency();
    this.requireAuth();
    return {
      schema_version: '1.1.0',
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
