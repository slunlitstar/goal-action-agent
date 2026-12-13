// 模拟后端（打包 APK 时的默认实现）。
//
// 对齐目标：除「对话不接入真实 agent」外，用户看到的行为与真实后端一致。
// 依据是 backend/app/services/*.py 与 backend/app/api/v1/*.py：
//   - 哪些写操作会 bump revision、哪些不会；
//   - 校验顺序、错误码与中文文案；
//   - 提案生成/编辑/接受的复核规则；
//   - 复盘、经验、导出与清空的字段结构。
// 数据只存在内存里，不引入随机性：日期取自运行时（Asia/Shanghai），
// 时间戳统一用 +08:00，ID 仍由 crypto.randomUUID 生成。
import { ApiError } from './errors';
import type { Backend } from './contract';
import type {
  AcceptInput,
  Ack,
  ApiEnvelope,
  AvailabilityPatch,
  CalendarData,
  CalendarDay,
  Capacity,
  ChangeRecord,
  ChatInput,
  ChatTurn,
  ClearInput,
  Dashboard,
  DayBudget,
  DeleteDraftInput,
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
  ModelConfig,
  ModelConfigCreate,
  ModelConfigPatch,
  ModelTestResult,
  ObservationInput,
  PlanProposal,
  ProposalGenerate,
  ProposalOutcome,
  ProposalPatch,
  ProposalSummary,
  RejectInput,
  Review,
  ReviewInput,
  ReviewResponse,
  SessionState,
  SettingsPatch,
  SourceStatement,
  Task,
  TaskChange,
  TaskDraft,
  TaskPatch,
  ValidationConflict,
  WorkspaceSettings,
} from './types';
import { addDays, diffDays, newId } from './format';

const MOCK_PASSWORD = 'demo123';
const TIMEZONE = 'Asia/Shanghai';
/** 后端内部记录：kind 比前端的 ChangeAction 更宽，goal_id 允许为 null（全局事件）。 */
type MockChangeRecord = Omit<ChangeRecord, 'action' | 'goal_id'> & {
  action: string;
  goal_id: string | null;
};

/** 取 Asia/Shanghai 的当天日期与带时区的时间戳，避免依赖设备时区。 */
function shanghaiStamp(offsetDays = 0): { date: string; iso: string } {
  const at = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(at);
  const get = (type: string): string =>
    parts.find((part) => part.type === type)?.value ?? '00';
  const hour = get('hour') === '24' ? '00' : get('hour');
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  return { date, iso: `${date}T${hour}:${get('minute')}:${get('second')}+08:00` };
}

function shanghaiDay(offsetDays = 0): string {
  return shanghaiStamp(offsetDays).date;
}

function shanghaiAt(offsetDays: number, time: string): string {
  return `${shanghaiDay(offsetDays)}T${time}+08:00`;
}

/** 与后端 core/errors.py 一致：统一抛 ApiError(status, { code, message, details })。 */
function fail(
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): never {
  throw new ApiError(status, details ? { code, message, details } : { code, message });
}

const NEGATION_WORDS = ['没', '未', '别', '尚未'] as const;
const DONE_WORDS = ['完成', '做完', '搞定', '学完'] as const;
const BLOCK_WORDS = ['卡住', '受阻', '不会', '太难'] as const;
const REMAINING_RE = /剩\s*(\d+)\s*分钟?/;
const SPENT_RE = /(?:用了|花了|投入|用了我|花了我)\s*(\d+)\s*分钟/;
const SAVE_HINTS = ['经验', '整理', '保存', '形成'] as const;
const OBSERVED_HINTS = ['试过', '观察', '今天', '这次'] as const;

const UNIT_MINUTES = 30;
const TOTAL_UNITS = 6;

interface PlannerTask {
  task_id?: string;
  title: string;
  estimated_minutes: number;
  scheduled_date: string | null;
  required: boolean;
  notes: string;
}

interface PlannerCandidate {
  outcome: ProposalOutcome;
  summary: string;
  reasons: string[];
  questions: string[];
  tasks: PlannerTask[];
  total_required_minutes: number;
}

/** 生成后的提案片段：与 _assemble_payload / _adjust_capacity 的输出同构。 */
interface AssembledPayload {
  summary: string;
  can_accept: boolean;
  outcome: ProposalOutcome;
  reasons: string[];
  changes: TaskChange[];
  capacity: Capacity;
}

function containsAny(text: string, words: readonly string[]): boolean {
  return words.some((word) => text.includes(word));
}

export class MockBackend implements Backend {
  readonly simulated = true;

  private authenticated = false;
  private revision = 6;
  private goals: Goal[] = [];
  private tasks: Task[] = [];
  private availability: DayBudget[] = [];
  private proposals: PlanProposal[] = [];
  private feedbacks: FeedbackRecord[] = [];
  private messages: Message[] = [];
  private changes: MockChangeRecord[] = [];
  private experiences: Experience[] = [];
  private modelConfigs: ModelConfig[] = [];
  private settings: WorkspaceSettings = {
    model_source: 'agentarts',
    custom_config_id: null,
    store_conversation_history: true,
    default_provider_ready: true,
    default_provider_simulated: true,
    timezone: TIMEZONE,
    workspace_mode: 'single_demo_workspace',
  };
  private loginFailures: number[] = [];

  constructor() {
    this.seed();
  }

  // ---------------------------------------------------------------- 基础

  get serverToday(): string {
    return this.today();
  }

  private today(): string {
    return shanghaiDay();
  }

  private stamp(): string {
    return shanghaiStamp().iso;
  }

  private meta() {
    return {
      request_id: newId(),
      revision: this.revision,
      provider: 'mock' as const,
      simulated: true,
      server_time: this.stamp(),
    };
  }

  private wrap<T>(data: T): ApiEnvelope<T> {
    return { data, meta: this.meta() };
  }

  private async latency(): Promise<void> {
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
  }

  private requireAuth(): void {
    if (!this.authenticated) {
      fail(401, 'UNAUTHORIZED', '请先解锁工作区。');
    }
  }

  private checkRevision(baseRevision: number): void {
    if (baseRevision !== this.revision) {
      fail(
        409,
        'REVISION_CONFLICT',
        `数据版本已过期，请刷新后重试（当前 revision=${this.revision}）。`,
        { current_revision: this.revision, given_revision: baseRevision },
      );
    }
  }

  private bump(): void {
    this.revision += 1;
  }

  private change(
    goalId: string | null,
    action: string,
    summary: string,
    revision: number,
  ): void {
    this.changes.unshift({
      id: newId(),
      goal_id: goalId,
      action,
      summary,
      revision,
      created_at: this.stamp(),
    });
  }

  private seededChange(
    goalId: string | null,
    action: string,
    summary: string,
    revision: number,
    createdAt: string,
  ): MockChangeRecord {
    return { id: newId(), goal_id: goalId, action, summary, revision, created_at: createdAt };
  }

  private toSummary(proposal: PlanProposal): ProposalSummary {
    return {
      id: proposal.id,
      goal_id: proposal.goal_id,
      kind: proposal.kind,
      status: proposal.status,
      base_revision: proposal.base_revision,
      summary: proposal.summary,
      can_accept: proposal.can_accept,
    };
  }

  private pendingProposals(goalId?: string): ProposalSummary[] {
    return this.proposals
      .filter((p) => p.status === 'pending' && (!goalId || p.goal_id === goalId))
      .map((p) => this.toSummary(p));
  }

  private budgetMap(): Map<string, number> {
    return new Map(this.availability.map((d) => [d.date, d.available_minutes]));
  }

  /** 未完成任务在每日的占用；remaining 为 null 时记为「剩余量未知」。 */
  private occupancy(excludeGoalId?: string): {
    occupancy: Map<string, number>;
    unknown: Map<string, string[]>;
  } {
    const occupancy = new Map<string, number>();
    const unknown = new Map<string, string[]>();
    for (const task of this.tasks) {
      if (task.execution_status === 'done' || !task.scheduled_date) continue;
      if (excludeGoalId && task.goal_id === excludeGoalId) continue;
      if (task.remaining_minutes === null) {
        unknown.set(task.scheduled_date, [
          ...(unknown.get(task.scheduled_date) ?? []),
          task.id,
        ]);
        continue;
      }
      occupancy.set(
        task.scheduled_date,
        (occupancy.get(task.scheduled_date) ?? 0) + task.remaining_minutes,
      );
    }
    return { occupancy, unknown };
  }

  private providerStatus(): { ready: boolean; simulated: boolean } {
    if (this.settings.model_source === 'custom') {
      const config = this.modelConfigs.find((c) => c.id === this.settings.custom_config_id);
      return { ready: Boolean(config && config.last_test_status === 'passed'), simulated: false };
    }
    return { ready: true, simulated: true };
  }

  /** 与后端 get_settings_detail 一致：ready/simulated 是派生值，不直接存库。 */
  private settingsView(): WorkspaceSettings {
    const status = this.providerStatus();
    return {
      ...this.settings,
      default_provider_ready: status.ready,
      default_provider_simulated: status.simulated,
    };
  }

  private goalDetail(goal: Goal): GoalDetail {
    return {
      goal,
      tasks: this.tasks
        .filter((t) => t.goal_id === goal.id)
        .sort((a, b) => {
          if (a.scheduled_date === b.scheduled_date) return 0;
          if (a.scheduled_date === null) return -1;
          if (b.scheduled_date === null) return 1;
          return a.scheduled_date < b.scheduled_date ? -1 : 1;
        }),
      availability: this.availability
        .filter((d) => d.date <= goal.deadline)
        .sort((a, b) => (a.date < b.date ? -1 : 1)),
      pending_proposals: this.pendingProposals(goal.id),
    };
  }

  private findGoal(goalId: string): Goal {
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) fail(404, 'NOT_FOUND', '目标不存在。', { goal_id: goalId });
    return goal;
  }

  private findProposal(proposalId: string): PlanProposal {
    const proposal = this.proposals.find((p) => p.id === proposalId);
    if (!proposal) fail(404, 'NOT_FOUND', '草案不存在。', { proposal_id: proposalId });
    return proposal;
  }

  private findExperience(id: string): Experience {
    const experience = this.experiences.find((e) => e.id === id);
    if (!experience) fail(404, 'NOT_FOUND', '经验不存在。', { experience_id: id });
    return experience;
  }

  private findModelConfig(id: string): ModelConfig {
    const config = this.modelConfigs.find((c) => c.id === id);
    if (!config) fail(404, 'NOT_FOUND', '配置不存在。', { config_id: id });
    return config;
  }

  private resetToDefaultProvider(): void {
    this.settings.model_source = 'agentarts';
    this.settings.custom_config_id = null;
  }

  // ---------------------------------------------------------------- 种子数据

  private seed(): void {
    const day = (offset: number): string => shanghaiDay(offset);
    const goalId = '11111111-1111-4111-8111-111111111111';

    const goal: Goal = {
      id: goalId,
      title: '课程期末复习',
      description: '把六个复习单元在期末前过完，每天安排一到两个。',
      deadline: day(5),
      status: 'active',
      created_at: shanghaiAt(-2, '09:00:00'),
      updated_at: shanghaiAt(0, '10:00:00'),
    };

    const unit = (index: number, scheduled: string): Task => ({
      id: `task-${index}`,
      goal_id: goalId,
      title: `复习单元${index}`,
      estimated_minutes: UNIT_MINUTES,
      remaining_minutes: UNIT_MINUTES,
      execution_status: 'todo',
      scheduled_date: scheduled,
      required: true,
      notes: '',
    });

    // 相对「今天」排期：昨天完成 1 个、今天进行中 1 个、明天预算为 0 因此第 3 个顺延到后面。
    const tasks: Task[] = [
      { ...unit(1, day(-1)), execution_status: 'done', remaining_minutes: 0 },
      { ...unit(2, day(0)), execution_status: 'partial', remaining_minutes: 15 },
      unit(3, day(5)),
      unit(4, day(2)),
      unit(5, day(3)),
      unit(6, day(4)),
    ];

    this.goals = [goal];
    this.tasks = tasks;
    this.availability = [
      { date: day(-1), available_minutes: 60 },
      { date: day(0), available_minutes: 180 },
      { date: day(1), available_minutes: 0 },
      { date: day(2), available_minutes: 60 },
      { date: day(3), available_minutes: 60 },
      { date: day(4), available_minutes: 60 },
      { date: day(5), available_minutes: 60 },
    ];
    this.feedbacks = [
      {
        id: 'fb-1',
        task_id: 'task-1',
        execution_status: 'done',
        remaining_minutes: 0,
        spent_minutes: 30,
        note: '按计划完成',
        is_correction: false,
        created_at: shanghaiAt(-1, '20:10:00'),
      },
      {
        id: 'fb-2',
        task_id: 'task-2',
        execution_status: 'partial',
        remaining_minutes: 15,
        spent_minutes: 15,
        note: '今天只复习了前一半',
        is_correction: false,
        created_at: shanghaiAt(0, '09:20:00'),
      },
    ];
    this.messages = [
      {
        id: 'msg-1',
        goal_id: goalId,
        role: 'user',
        content: `帮我把「课程期末复习」拆成每天能完成的任务，${day(5)} 前过完。`,
        created_at: shanghaiAt(-2, '09:00:30'),
      },
      {
        id: 'msg-2',
        goal_id: goalId,
        role: 'assistant',
        content: `已按每天可用时间排好 6 个复习单元，预计 ${day(5)} 前完成。有变化随时告诉我。`,
        created_at: shanghaiAt(-2, '09:01:00'),
      },
      {
        id: 'msg-3',
        goal_id: goalId,
        role: 'user',
        content: '今天有点忙，可能只剩半小时。',
        created_at: shanghaiAt(0, '09:15:00'),
      },
    ];
    this.changes = [
      this.seededChange(
        goalId,
        'initial_plan_accepted',
        '计划把「课程期末复习」拆成 6 个复习单元，按每日可用时间排期。',
        2,
        shanghaiAt(-2, '09:05:00'),
      ),
      this.seededChange(
        goalId,
        'feedback_saved',
        '任务反馈已保存：复习单元1（done）',
        0,
        shanghaiAt(-1, '20:10:00'),
      ),
      this.seededChange(
        null,
        'budget_edited',
        '共享预算已更新 2 天。',
        0,
        shanghaiAt(-1, '21:00:00'),
      ),
      this.seededChange(
        goalId,
        'adjustment_accepted',
        '确认调整，1 个任务已顺延。',
        5,
        shanghaiAt(0, '08:30:00'),
      ),
      this.seededChange(
        goalId,
        'feedback_saved',
        '任务反馈已保存：复习单元2（partial）',
        0,
        shanghaiAt(0, '09:20:00'),
      ),
    ];
    this.proposals = [];
    this.experiences = [];
    this.modelConfigs = [];
  }

  // ---------------------------------------------------------------- 会话

  async getSession(): Promise<ApiEnvelope<SessionState>> {
    await this.latency();
    return this.wrap({ authenticated: this.authenticated, authentication_required: true });
  }

  async createSession(password: string): Promise<ApiEnvelope<SessionState>> {
    await this.latency();
    const now = Date.now();
    this.loginFailures = this.loginFailures.filter((at) => now - at < 60_000);
    if (this.loginFailures.length >= 5) {
      fail(429, 'RATE_LIMITED', '尝试次数过多，请稍后重试。');
    }
    if (password !== MOCK_PASSWORD) {
      this.loginFailures.push(now);
      fail(401, 'UNAUTHORIZED', '访问密码错误。');
    }
    this.loginFailures = [];
    this.authenticated = true;
    return this.wrap({ authenticated: true, authentication_required: true });
  }

  async deleteSession(): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.authenticated = false;
    return this.wrap({ ok: true, message: '已退出会话。' });
  }

  async getHealth(): Promise<ApiEnvelope<Health>> {
    await this.latency();
    return this.wrap({ status: 'ok' });
  }

  // ---------------------------------------------------------------- 目标

  async getDashboard(): Promise<ApiEnvelope<Dashboard>> {
    await this.latency();
    this.requireAuth();
    const today = this.today();
    // 后端 dashboard 的 provider 状态取自运行环境（simulated 部署恒为 mock），
    // 与工作区设置里的 model_source 无关。
    return this.wrap({
      today,
      today_tasks: this.tasks.filter((t) => t.scheduled_date === today),
      goals: this.listGoalsSync(),
      pending_proposals: this.pendingProposals(),
      default_provider_ready: true,
      default_provider_simulated: true,
    });
  }

  private listGoalsSync(): Goal[] {
    return [...this.goals].sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
  }

  async listGoals(): Promise<ApiEnvelope<Goal[]>> {
    await this.latency();
    this.requireAuth();
    return this.wrap(this.listGoalsSync());
  }

  async createGoal(input: GoalCreate): Promise<ApiEnvelope<Goal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);

    const seen = new Set<string>();
    for (const item of input.available_minutes_by_date) {
      if (seen.has(item.date)) {
        fail(422, 'VALIDATION_ERROR', '每日预算日期不能重复。', { date: item.date });
      }
      seen.add(item.date);
      if (item.date > input.deadline) {
        fail(422, 'VALIDATION_ERROR', '预算日期不能晚于目标截止日期。', {
          date: item.date,
          deadline: input.deadline,
        });
      }
    }

    if (!input.replace_existing_budget) {
      for (const item of input.available_minutes_by_date) {
        const existing = this.availability.find((d) => d.date === item.date);
        if (existing && existing.available_minutes !== item.available_minutes) {
          fail(
            409,
            'BUDGET_CONFLICT',
            `日期 ${item.date} 已有不同的共享预算，确认后才能覆盖。`,
            { date: item.date },
          );
        }
      }
    }

    if (input.replace_existing_budget) {
      this.availability = [];
    }
    for (const item of input.available_minutes_by_date) {
      const existing = this.availability.find((d) => d.date === item.date);
      if (existing) existing.available_minutes = item.available_minutes;
      else this.availability.push({ ...item });
    }

    const goal: Goal = {
      id: newId(),
      title: input.title,
      description: input.description,
      deadline: input.deadline,
      status: 'draft',
      created_at: this.stamp(),
      updated_at: this.stamp(),
    };
    this.goals.push(goal);
    this.bump();
    return this.wrap(goal);
  }

  async getGoal(goalId: string): Promise<ApiEnvelope<GoalDetail>> {
    await this.latency();
    this.requireAuth();
    return this.wrap(this.goalDetail(this.findGoal(goalId)));
  }

  async patchGoal(goalId: string, input: GoalPatch): Promise<ApiEnvelope<GoalDetail>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const goal = this.findGoal(goalId);

    const edited: string[] = [];
    if (input.title !== undefined) {
      goal.title = input.title;
      edited.push('title');
    }
    if (input.description !== undefined) {
      goal.description = input.description;
      edited.push('description');
    }
    if (input.deadline !== undefined) {
      const today = this.today();
      if (input.deadline < today) {
        fail(422, 'VALIDATION_ERROR', '截止日期不能早于当前日期。', {
          today,
          deadline: input.deadline,
        });
      }
      const scheduled = this.tasks
        .filter((t) => t.goal_id === goal.id && t.scheduled_date !== null)
        .map((t) => t.scheduled_date as string)
        .sort();
      const latest = scheduled.length > 0 ? scheduled[scheduled.length - 1] : null;
      if (latest && input.deadline < latest) {
        fail(422, 'VALIDATION_ERROR', '截止日期不能早于已有任务的排期。', {
          latest_task_date: latest,
          deadline: input.deadline,
        });
      }
      goal.deadline = input.deadline;
      edited.push('deadline');
    }
    if (edited.length === 0) {
      fail(422, 'VALIDATION_ERROR', '没有需要更新的字段。');
    }

    goal.updated_at = this.stamp();
    this.change(goal.id, 'goal_edited', `目标信息已更新：${goal.title}`, 0);
    this.bump();
    return this.wrap(this.goalDetail(goal));
  }

  async deleteDraft(goalId: string, input: DeleteDraftInput): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const goal = this.goals.find((g) => g.id === goalId);
    if (!goal) fail(404, 'NOT_FOUND', '草稿不存在。');
    if (input.confirm_delete !== true) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。');
    }

    const goalTaskIds = new Set(
      this.tasks.filter((t) => t.goal_id === goal.id).map((t) => t.id),
    );
    const hasTask = this.tasks.some((t) => t.goal_id === goal.id);
    const hasAcceptedProposal = this.proposals.some(
      (p) => p.goal_id === goal.id && p.status === 'accepted',
    );
    const hasFeedback = this.feedbacks.some((f) => goalTaskIds.has(f.task_id));
    if (goal.status !== 'draft' || hasTask || hasAcceptedProposal || hasFeedback) {
      fail(409, 'DRAFT_DELETE_FORBIDDEN', '已有正式计划或执行记录，不能作为草稿删除。');
    }

    this.goals = this.goals.filter((g) => g.id !== goal.id);
    this.messages = this.messages.filter((m) => m.goal_id !== goal.id);
    this.changes = this.changes.filter((c) => c.goal_id !== goal.id);
    this.proposals = this.proposals.filter((p) => p.goal_id !== goal.id);
    for (const experience of this.experiences) {
      if (experience.goal_id === goal.id) {
        experience.goal_id = null;
        experience.enabled = false;
        experience.lifecycle_status = 'inactive';
      }
    }
    this.bump();
    return this.wrap({
      ok: true,
      message: '草稿已删除，共享时间预算和已保存经验保留。',
    });
  }

  async patchAvailability(input: AvailabilityPatch): Promise<ApiEnvelope<DayBudget[]>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);

    if (input.days.length === 0) fail(422, 'VALIDATION_ERROR', '输入或候选不合法。');
    const seen = new Set<string>();
    const today = this.today();
    for (const day of input.days) {
      if (seen.has(day.date)) {
        fail(422, 'VALIDATION_ERROR', '每日预算日期不能重复。', { date: day.date });
      }
      seen.add(day.date);
      if (day.date < today) {
        fail(422, 'VALIDATION_ERROR', '不能修改当前日期之前的预算。', { date: day.date });
      }
    }

    for (const day of input.days) {
      const existing = this.availability.find((d) => d.date === day.date);
      if (existing) existing.available_minutes = day.available_minutes;
      else this.availability.push({ ...day });
    }
    this.change(null, 'budget_edited', `共享预算已更新 ${seen.size} 天。`, 0);
    this.bump();
    return this.wrap([...this.availability].sort((a, b) => (a.date < b.date ? -1 : 1)));
  }

  // ---------------------------------------------------------------- 提案

  /** 与 adapters/mock.py 的 generate_initial_plan 等价：6 个 30 分钟单元贪心排期。 */
  private buildInitialCandidate(goal: Goal): PlannerCandidate {
    const today = this.today();
    const { occupancy } = this.occupancy(goal.id);
    const days = this.availability
      .filter((d) => d.date >= today && d.date <= goal.deadline)
      .sort((a, b) => (a.date < b.date ? -1 : 1));

    let remainingUnits = TOTAL_UNITS;
    let unitIndex = 1;
    const tasks: PlannerTask[] = [];
    for (const day of days) {
      const free = day.available_minutes - (occupancy.get(day.date) ?? 0);
      const unitsToday = Math.max(0, Math.floor(free / UNIT_MINUTES));
      for (let i = 0; i < unitsToday && remainingUnits > 0; i += 1) {
        tasks.push({
          title: `复习单元${unitIndex}`,
          estimated_minutes: UNIT_MINUTES,
          scheduled_date: day.date,
          required: true,
          notes: '模拟适配器生成，不是真实平台结果。',
        });
        remainingUnits -= 1;
        unitIndex += 1;
      }
      if (remainingUnits === 0) break;
    }

    const totalWork = TOTAL_UNITS * UNIT_MINUTES;
    if (remainingUnits === 0) {
      return {
        outcome: 'feasible',
        summary: `将${TOTAL_UNITS}项${UNIT_MINUTES}分钟任务安排在截止前。`,
        reasons: [`总任务${totalWork}分钟，逐日不超共享预算。`],
        questions: [],
        tasks,
        total_required_minutes: totalWork,
      };
    }
    return {
      outcome: 'infeasible',
      summary: '剩余容量不足以安排全部必需任务。',
      reasons: [`仍缺${remainingUnits * UNIT_MINUTES}分钟预算，未提出延期或删减。`],
      questions: [],
      tasks: [],
      total_required_minutes: totalWork,
    };
  }

  /** 与 adapters/mock.py 的 generate_adjustment_plan 等价。 */
  private buildAdjustCandidate(goal: Goal): PlannerCandidate {
    const today = this.today();
    const { occupancy, unknown } = this.occupancy(goal.id);
    const days = this.availability
      .filter((d) => d.date >= today && d.date <= goal.deadline)
      .sort((a, b) => (a.date < b.date ? -1 : 1));

    const unfinished = this.tasks.filter(
      (t) => t.goal_id === goal.id && t.execution_status !== 'done',
    );
    const unknownTasks = unfinished.filter((t) => t.remaining_minutes === null);
    const unknownDays = days.filter((d) => unknown.has(d.date));
    if (unknownTasks.length > 0 || unknownDays.length > 0) {
      return {
        outcome: 'needs_clarification',
        summary: '存在剩余量未知的任务，暂时无法给出可接受的调整。',
        reasons: unknownTasks.map(
          (t) => `任务「${t.title}」剩余量未知，请先澄清还剩多少分钟。`,
        ),
        questions: ['请补充上述任务还剩多少分钟，再重新生成调整。'],
        tasks: [],
        total_required_minutes: 0,
      };
    }

    const free = new Map<string, number>(
      days.map((d) => [
        d.date,
        Math.max(0, d.available_minutes - (occupancy.get(d.date) ?? 0)),
      ]),
    );
    const orderedDates = [...free.keys()].sort();

    const tasks: PlannerTask[] = [];
    let feasible = true;
    for (const task of unfinished) {
      const need = task.remaining_minutes as number;
      let placed: string | null = null;
      for (const date of orderedDates) {
        if ((free.get(date) ?? 0) >= need) {
          placed = date;
          free.set(date, (free.get(date) ?? 0) - need);
          break;
        }
      }
      if (placed === null) {
        feasible = false;
        const fallback =
          task.scheduled_date ?? (orderedDates.length > 0 ? orderedDates[0] : shanghaiDay());
        tasks.push({
          task_id: task.id,
          title: task.title,
          estimated_minutes: need,
          scheduled_date: fallback,
          required: true,
          notes: '模拟调整：未找到可行新日期。',
        });
        continue;
      }
      tasks.push({
        task_id: task.id,
        title: task.title,
        estimated_minutes: need,
        scheduled_date: placed,
        required: true,
        notes: '模拟适配器调整排期，不是真实平台结果。',
      });
    }

    const total = tasks.reduce((sum, t) => sum + t.estimated_minutes, 0);
    return {
      outcome: feasible ? 'feasible' : 'infeasible',
      summary: feasible
        ? '已按可用容量重新安排未完成任务。'
        : '无法在截止前安排全部未完成任务。',
      reasons: [`未完成任务合计 ${total} 分钟，仅调整未完成任务日期。`],
      questions: [],
      tasks,
      total_required_minutes: total,
    };
  }

  private capacityOfInitial(goal: Goal, candidate: PlannerCandidate): Capacity {
    const today = this.today();
    const budget = this.budgetMap();
    const { occupancy, unknown } = this.occupancy(goal.id);
    const conflicts: ValidationConflict[] = [];

    const dayLoad = new Map<string, number>();
    for (const task of candidate.tasks) {
      const date = task.scheduled_date;
      if (!date) continue;
      dayLoad.set(date, (dayLoad.get(date) ?? 0) + task.estimated_minutes);
    }
    for (const [date, load] of [...dayLoad.entries()].sort()) {
      if (date < today || date > goal.deadline) {
        conflicts.push({
          code: 'DATE_OUT_OF_RANGE',
          message: `日期 ${date} 超出当前日期到截止日的范围。`,
          task_ids: [],
          date,
        });
        continue;
      }
      const unknownIds = unknown.get(date) ?? [];
      if (unknownIds.length > 0) {
        conflicts.push({
          code: 'WORKLOAD_UNKNOWN',
          message: `日期 ${date} 存在剩余量未知的任务，无法核对容量，请先澄清剩余分钟。`,
          task_ids: unknownIds,
          date,
        });
      }
      const cap = budget.get(date) ?? 0;
      const used = occupancy.get(date) ?? 0;
      if (load + used > cap) {
        conflicts.push({
          code: 'DAILY_CAPACITY_EXCEEDED',
          message: `日期 ${date} 排期 ${load + used} 分钟，超过预算 ${cap} 分钟。`,
          task_ids: [],
          date,
        });
      }
    }
    for (const [date, ids] of [...unknown.entries()].sort()) {
      if (date < today || date > goal.deadline) continue;
      if (dayLoad.has(date)) continue;
      conflicts.push({
        code: 'WORKLOAD_UNKNOWN',
        message: `日期 ${date} 存在剩余量未知的任务，无法核对容量。`,
        task_ids: ids,
        date,
      });
    }

    let totalRequired =
      candidate.total_required_minutes > 0
        ? candidate.total_required_minutes
        : candidate.tasks.reduce((sum, t) => sum + t.estimated_minutes, 0);
    if (totalRequired === 0 && candidate.tasks.length === 0) {
      conflicts.push({
        code: 'WORKLOAD_UNKNOWN',
        message:
          '候选未提供可独立计算的结构化工作量；需求与缺口数字暂不可用，请阅读结论及说明。',
        task_ids: [],
      });
      totalRequired = 0;
    }
    let totalAvailable = 0;
    for (const [date, cap] of budget) {
      if (date < today || date > goal.deadline) continue;
      totalAvailable += Math.max(0, cap - (occupancy.get(date) ?? 0));
    }
    return {
      required_remaining_minutes: totalRequired,
      available_minutes: totalAvailable,
      deficit_minutes: Math.max(0, totalRequired - totalAvailable),
      conflicts,
    };
  }

  private assembleInitial(goal: Goal, candidate: PlannerCandidate): AssembledPayload {
    const capacity = this.capacityOfInitial(goal, candidate);
    const changes: TaskChange[] = candidate.tasks.map((task) => {
      const after: Task = {
        id: newId(),
        goal_id: goal.id,
        title: task.title,
        estimated_minutes: task.estimated_minutes,
        remaining_minutes: task.estimated_minutes,
        execution_status: 'todo',
        scheduled_date: task.scheduled_date,
        required: task.required,
        notes: task.notes,
      };
      return {
        operation: 'create',
        task_id: after.id,
        before: null,
        after,
        reason: '初始排期',
      };
    });
    const reasons = [
      ...candidate.reasons,
      ...candidate.questions.map((q) => `待补充：${q}`),
    ];
    return {
      summary: candidate.summary,
      can_accept:
        candidate.outcome === 'feasible' &&
        capacity.conflicts.length === 0 &&
        changes.length > 0,
      outcome: candidate.outcome,
      reasons,
      changes,
      capacity,
    };
  }

  /** 与 _adjust_capacity 等价：接受/编辑调整草案时重新核对共享容量。 */
  private adjustCapacity(goal: Goal, overrides: Map<string, string | null>): Capacity {
    const today = this.today();
    const budget = this.budgetMap();
    const { occupancy: otherOccupancy, unknown: otherUnknown } = this.occupancy(goal.id);
    const conflicts: ValidationConflict[] = [];

    const dayLoad = new Map<string, number>();
    const dayUnknown = new Map<string, string[]>();
    let totalRequired = 0;

    for (const task of this.tasks) {
      if (task.goal_id !== goal.id || task.execution_status === 'done') continue;
      const effective = overrides.has(task.id) ? overrides.get(task.id)! : task.scheduled_date;
      if (effective === null) {
        conflicts.push({
          code: 'UNSCHEDULED_TASK',
          message: '未完成任务缺少排期。',
          task_ids: [task.id],
        });
        continue;
      }
      if (task.remaining_minutes === null) {
        dayUnknown.set(effective, [...(dayUnknown.get(effective) ?? []), task.id]);
        continue;
      }
      totalRequired += task.remaining_minutes;
      dayLoad.set(effective, (dayLoad.get(effective) ?? 0) + task.remaining_minutes);
    }

    const allDays = new Set<string>([...dayLoad.keys(), ...dayUnknown.keys()]);
    for (const date of [...otherOccupancy.keys(), ...otherUnknown.keys()]) {
      if (date >= today && date <= goal.deadline) allDays.add(date);
    }

    for (const date of [...allDays].sort()) {
      if (date < today || date > goal.deadline) {
        conflicts.push({
          code: 'DATE_OUT_OF_RANGE',
          message: `日期 ${date} 超出当前日期到截止日的范围。`,
          task_ids: [],
          date,
        });
        continue;
      }
      const unknownIds = [
        ...(dayUnknown.get(date) ?? []),
        ...(otherUnknown.get(date) ?? []),
      ];
      if (unknownIds.length > 0) {
        conflicts.push({
          code: 'WORKLOAD_UNKNOWN',
          message: `日期 ${date} 存在剩余量未知的任务，无法核对容量，请先澄清剩余分钟。`,
          task_ids: unknownIds,
          date,
        });
      }
      const load = dayLoad.get(date) ?? 0;
      const used = otherOccupancy.get(date) ?? 0;
      const cap = budget.get(date) ?? 0;
      if (load + used > cap) {
        conflicts.push({
          code: 'DAILY_CAPACITY_EXCEEDED',
          message: `日期 ${date} 排期 ${load + used} 分钟，超过预算 ${cap} 分钟（含其他目标占用）。`,
          task_ids: [],
          date,
        });
      }
    }

    let totalAvailable = 0;
    for (const [date, cap] of budget) {
      if (date < today || date > goal.deadline) continue;
      totalAvailable += Math.max(0, cap - (otherOccupancy.get(date) ?? 0));
    }
    return {
      required_remaining_minutes: totalRequired,
      available_minutes: totalAvailable,
      deficit_minutes: Math.max(0, totalRequired - totalAvailable),
      conflicts,
    };
  }

  private assembleAdjust(goal: Goal, candidate: PlannerCandidate): AssembledPayload {
    const overrides = new Map<string, string | null>();
    for (const item of candidate.tasks) {
      if (item.task_id) overrides.set(item.task_id, item.scheduled_date);
    }
    const changes: TaskChange[] = [];
    for (const task of this.tasks) {
      if (task.goal_id !== goal.id || task.execution_status === 'done') continue;
      const nextDate = overrides.has(task.id) ? overrides.get(task.id)! : task.scheduled_date;
      if (nextDate === task.scheduled_date) continue;
      changes.push({
        operation: 'update',
        task_id: task.id,
        before: { ...task },
        after: { ...task, scheduled_date: nextDate },
        reason: '调整排期',
      });
    }
    const capacity = this.adjustCapacity(goal, overrides);
    return {
      summary: candidate.summary,
      can_accept:
        candidate.outcome === 'feasible' && capacity.conflicts.length === 0,
      outcome: candidate.outcome,
      reasons: [
        ...candidate.reasons,
        ...candidate.questions.map((q) => `待补充：${q}`),
      ],
      changes,
      capacity,
    };
  }

  private experienceReferences(goal: Goal, enabled: boolean): NonNullable<PlanProposal['experience_references']> {
    if (!enabled) return [];
    return this.experiences
      .filter(
        (e) =>
          e.lifecycle_status === 'confirmed' &&
          e.enabled &&
          (e.goal_id === null || e.goal_id === goal.id),
      )
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
      .slice(0, 3)
      .map((e) => ({
        experience_id: e.id,
        title: e.title,
        application_reason: `已确认经验「${e.title}」与本次排期情境相似，可作为安排参考。`,
      }));
  }

  async generateProposal(
    goalId: string,
    input: ProposalGenerate,
  ): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const goal = this.findGoal(goalId);
    const goalStatus = goal.status;
    const goalDeadline = goal.deadline;

    if (input.kind === 'initial') {
      if (goal.status !== 'draft') {
        fail(409, 'INITIAL_PLAN_EXISTS', '目标已有正式计划，不能再次生成初始计划。');
      }
    } else if (goal.status !== 'active') {
      fail(422, 'VALIDATION_ERROR', '仅已确认正式计划的目标才能生成调整草案。');
    }

    const candidate =
      input.kind === 'initial'
        ? this.buildInitialCandidate(goal)
        : this.buildAdjustCandidate(goal);

    // 生成是异步动作，落库前再核对一次版本与目标状态。
    this.checkRevision(input.base_revision);
    if (goal.status !== goalStatus || goal.deadline !== goalDeadline) {
      fail(409, 'REVISION_CONFLICT', '生成期间目标状态或日期已变化，请重新生成。');
    }

    const assembled =
      input.kind === 'initial'
        ? this.assembleInitial(goal, candidate)
        : this.assembleAdjust(goal, candidate);
    const references =
      input.kind === 'initial'
        ? this.experienceReferences(goal, input.use_experiences !== false)
        : [];

    const proposal: PlanProposal = {
      id: newId(),
      goal_id: goal.id,
      kind: input.kind,
      status: 'pending',
      base_revision: input.base_revision,
      summary: assembled.summary,
      can_accept: assembled.can_accept,
      outcome: assembled.outcome,
      reasons: assembled.reasons,
      changes: assembled.changes,
      capacity: assembled.capacity,
      provider: 'mock',
      created_at: this.stamp(),
      applied_revision: null,
      experience_references: references,
    };
    this.proposals.unshift(proposal);
    return this.wrap(proposal);
  }

  async getProposal(proposalId: string): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    return this.wrap({ ...this.findProposal(proposalId) });
  }

  async patchProposal(
    proposalId: string,
    input: ProposalPatch,
  ): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const proposal = this.findProposal(proposalId);
    if (proposal.status !== 'pending') {
      fail(
        409,
        'PROPOSAL_NOT_PENDING',
        `草案当前状态为 ${proposal.status}，无法编辑。`,
        { status: proposal.status },
      );
    }
    const goal = this.findGoal(proposal.goal_id);
    const index = this.proposals.indexOf(proposal);

    if (proposal.kind === 'initial') {
      const drafts = input.initial_tasks ?? [];
      if (drafts.length === 0 || (input.adjustments?.length ?? 0) > 0) {
        fail(
          422,
          'VALIDATION_ERROR',
          'initial 草案仅接受 initial_tasks，且不可同时提供 adjustments。',
        );
      }
      for (const draft of drafts) {
        if (!draft.scheduled_date) {
          fail(
            422,
            'VALIDATION_ERROR',
            '请为每个初始候选任务填写安排日期，原候选未修改。',
          );
        }
      }
      const tasks: PlannerTask[] = drafts.map((draft: TaskDraft) => ({
        title: draft.title,
        estimated_minutes: draft.estimated_minutes,
        scheduled_date: draft.scheduled_date,
        required: draft.required,
        notes: draft.notes,
      }));
      const assembled = this.assembleInitial(goal, {
        outcome: 'feasible',
        summary: proposal.summary,
        reasons: [],
        questions: [],
        tasks,
        total_required_minutes: tasks.reduce((sum, t) => sum + t.estimated_minutes, 0),
      });
      const next: PlanProposal = {
        ...proposal,
        ...assembled,
        base_revision: input.base_revision,
      };
      this.proposals[index] = next;
      return this.wrap({ ...next });
    }

    const adjustments = input.adjustments ?? [];
    if (adjustments.length === 0 || (input.initial_tasks?.length ?? 0) > 0) {
      fail(
        422,
        'VALIDATION_ERROR',
        'adjust 草案仅接受 adjustments，且不可同时提供 initial_tasks。',
      );
    }
    const overrides = new Map<string, string | null>();
    for (const adjustment of adjustments) {
      const task = this.tasks.find(
        (t) => t.id === adjustment.task_id && t.goal_id === proposal.goal_id,
      );
      if (!task) {
        fail(404, 'NOT_FOUND', '调整任务不存在。', { task_id: adjustment.task_id });
      }
      if (task.execution_status === 'done') {
        fail(409, 'DONE_PROTECTED', '不能调整已完成任务。', { task_id: task.id });
      }
      overrides.set(task.id, adjustment.scheduled_date);
    }

    const changes: TaskChange[] = [];
    for (const task of this.tasks) {
      if (task.goal_id !== proposal.goal_id || task.execution_status === 'done') continue;
      const nextDate = overrides.has(task.id) ? overrides.get(task.id)! : task.scheduled_date;
      if (nextDate === task.scheduled_date) continue;
      changes.push({
        operation: 'update',
        task_id: task.id,
        before: { ...task },
        after: { ...task, scheduled_date: nextDate },
        reason: '调整排期',
      });
    }
    const capacity = this.adjustCapacity(goal, overrides);
    const next: PlanProposal = {
      ...proposal,
      changes,
      capacity,
      can_accept: capacity.conflicts.length === 0,
      base_revision: input.base_revision,
    };
    this.proposals[index] = next;
    return this.wrap({ ...next });
  }

  private referenceIds(proposal: PlanProposal): string[] {
    return Array.from(
      new Set((proposal.experience_references ?? []).map((ref) => ref.experience_id)),
    );
  }

  private validateReferences(proposal: PlanProposal): void {
    for (const id of this.referenceIds(proposal)) {
      const experience = this.experiences.find((e) => e.id === id);
      if (!experience || experience.lifecycle_status !== 'confirmed' || !experience.enabled) {
        fail(409, 'EXPERIENCE_NOT_APPLICABLE', '引用的经验不存在、已停用或未启用。', {
          experience_id: id,
        });
      }
    }
  }

  private markReferences(proposal: PlanProposal): void {
    for (const id of this.referenceIds(proposal)) {
      const experience = this.experiences.find((e) => e.id === id);
      if (experience) experience.reference_count += 1;
    }
  }

  async acceptProposal(proposalId: string, input: AcceptInput): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const proposal = this.findProposal(proposalId);
    if (proposal.status !== 'pending') {
      fail(
        409,
        'PROPOSAL_NOT_PENDING',
        `草案当前状态为 ${proposal.status}，无法接受。`,
        { status: proposal.status },
      );
    }
    const goal = this.findGoal(proposal.goal_id);
    const today = this.today();

    if (proposal.kind === 'adjust') {
      if (
        input.base_revision !== this.revision ||
        proposal.base_revision !== this.revision
      ) {
        fail(409, 'REVISION_CONFLICT', '草案版本过期，请刷新后重新生成。');
      }
      if (!proposal.can_accept) {
        fail(422, 'VALIDATION_ERROR', '该调整草案不可接受，请查看容量冲突说明。');
      }
      const overrides = new Map<string, string | null>();
      for (const change of proposal.changes) {
        const task = this.tasks.find(
          (t) => t.id === change.task_id && t.goal_id === proposal.goal_id,
        );
        if (!task || task.execution_status === 'done') {
          fail(
            409,
            'DONE_PROTECTED',
            '调整期间任务状态已变化，请刷新后重新生成。',
            { task_id: change.task_id },
          );
        }
        overrides.set(task.id, change.after.scheduled_date);
      }
      const capacity = this.adjustCapacity(goal, overrides);
      if (capacity.conflicts.length > 0) {
        fail(409, 'CAPACITY_CONFLICT', '接受时复核发现容量冲突，请刷新后重新生成。');
      }
      this.validateReferences(proposal);
      for (const change of proposal.changes) {
        const task = this.tasks.find((t) => t.id === change.task_id);
        if (task) task.scheduled_date = change.after.scheduled_date;
      }
      this.bump();
      this.markReferences(proposal);
      this.change(goal.id, 'adjustment_accepted', proposal.summary, this.revision);
      proposal.status = 'accepted';
      proposal.applied_revision = this.revision;
      return this.wrap({ ...proposal });
    }

    if (
      input.base_revision !== this.revision ||
      proposal.base_revision !== this.revision
    ) {
      fail(409, 'REVISION_CONFLICT', '草案生成后数据已变化或版本过期，请刷新后重新生成。');
    }
    if (!proposal.can_accept) {
      fail(422, 'VALIDATION_ERROR', '该草案不可接受，请查看容量冲突或缺口说明。');
    }
    if (goal.status !== 'draft') {
      fail(409, 'INITIAL_PLAN_EXISTS', '目标状态已变化，请刷新。');
    }

    const { occupancy, unknown } = this.occupancy(goal.id);
    const budget = this.budgetMap();
    const load = new Map<string, number>();
    for (const change of proposal.changes) {
      const date = change.after.scheduled_date;
      if (!date || date < today || date > goal.deadline) {
        fail(409, 'DATE_OUT_OF_RANGE', '草案日期已过期或超出截止日，请重新生成。');
      }
      load.set(date, (load.get(date) ?? 0) + change.after.estimated_minutes);
    }
    for (const [date, minutes] of [...load.entries()].sort()) {
      if ((unknown.get(date) ?? []).length > 0) {
        fail(
          409,
          'WORKLOAD_UNKNOWN',
          `日期 ${date} 存在剩余量未知的任务，请先澄清后再接受。`,
        );
      }
      if (minutes + (occupancy.get(date) ?? 0) > (budget.get(date) ?? 0)) {
        fail(
          409,
          'CAPACITY_CONFLICT',
          `接受时复核发现日期 ${date} 已超过共享容量，请刷新后重新生成。`,
        );
      }
    }

    this.validateReferences(proposal);
    for (const change of proposal.changes) {
      this.tasks.push({ ...change.after });
    }
    goal.status = 'active';
    goal.updated_at = this.stamp();
    this.bump();
    this.markReferences(proposal);
    this.change(goal.id, 'initial_plan_accepted', proposal.summary, this.revision);
    proposal.status = 'accepted';
    proposal.applied_revision = this.revision;
    return this.wrap({ ...proposal });
  }

  async rejectProposal(
    proposalId: string,
    _input: RejectInput,
  ): Promise<ApiEnvelope<PlanProposal>> {
    await this.latency();
    this.requireAuth();
    const proposal = this.findProposal(proposalId);
    if (proposal.status !== 'pending') {
      fail(
        409,
        'PROPOSAL_NOT_PENDING',
        `草案当前状态为 ${proposal.status}，无法拒绝。`,
        { status: proposal.status },
      );
    }
    proposal.status = 'rejected';
    return this.wrap({ ...proposal });
  }

  // ---------------------------------------------------------------- 反馈

  async patchTask(taskId: string, input: TaskPatch): Promise<ApiEnvelope<Task>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const title = input.title.trim();
    if (!title || Array.from(title).length > 200) {
      fail(422, 'VALIDATION_ERROR', '任务名称须为 1–200 个字符。');
    }
    const task = this.tasks.find((entry) => entry.id === taskId);
    if (!task) fail(404, 'NOT_FOUND', '任务不存在。', { task_id: taskId });
    if (task.title !== title) {
      const previousTitle = task.title;
      task.title = title;
      this.bump();
      this.change(task.goal_id, 'task_edited', `任务已改名：${previousTitle} → ${title}`, this.revision);
    }
    return this.wrap({ ...task });
  }

  async saveFeedback(taskId: string, input: FeedbackInput): Promise<ApiEnvelope<FeedbackRecord>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const task = this.tasks.find((t) => t.id === taskId);
    if (!task) fail(404, 'NOT_FOUND', '任务不存在。', { task_id: taskId });

    if (
      input.execution_status === 'partial' &&
      !(input.remaining_minutes !== null && input.remaining_minutes !== undefined && input.remaining_minutes > 0)
    ) {
      fail(
        422,
        'VALIDATION_ERROR',
        '「部分完成」必须填写大于 0 的剩余分钟数。',
      );
    }
    if (task.execution_status === 'done' && !input.is_correction) {
      fail(
        409,
        'CORRECTION_REQUIRED',
        '该任务已标记完成，如需更正请显式提交 is_correction=true。',
        { task_id: task.id },
      );
    }

    let remaining: number | null;
    if (input.execution_status === 'done') remaining = 0;
    else if (input.execution_status === 'partial') remaining = input.remaining_minutes as number;
    else if (input.execution_status === 'todo') remaining = task.estimated_minutes;
    else remaining = null;

    task.execution_status = input.execution_status;
    task.remaining_minutes = remaining;

    const feedback: FeedbackRecord = {
      id: newId(),
      task_id: task.id,
      execution_status: input.execution_status,
      remaining_minutes: remaining,
      spent_minutes: input.spent_minutes ?? null,
      note: input.note ?? '',
      is_correction: input.is_correction,
      created_at: this.stamp(),
    };
    this.feedbacks.unshift(feedback);
    this.change(
      task.goal_id,
      'feedback_saved',
      `任务反馈已保存：${task.title}（${input.execution_status}）`,
      0,
    );
    this.bump();
    return this.wrap(feedback);
  }

  // ---------------------------------------------------------------- 聊天

  async listMessages(
    goalId: string,
  ): Promise<ApiEnvelope<Message[]> & { store_conversation_history: boolean }> {
    await this.latency();
    this.requireAuth();
    this.findGoal(goalId);
    const messages = this.messages
      .filter((m) => m.goal_id === goalId)
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
      .map((m) => ({ ...m }));
    return {
      ...this.wrap(messages),
      store_conversation_history: this.settings.store_conversation_history,
    };
  }

  /** 与 services/messages.py 的 _understand 等价。 */
  private understand(
    task: Task | null,
    text: string,
  ): {
    reply: string;
    clarification: string | null;
    feedback_suggestion: FeedbackSuggestion | null;
    availability_suggestion: DayBudget[];
  } {
    const negated = containsAny(text, NEGATION_WORDS);
    const hasDoneWord = containsAny(text, DONE_WORDS);
    const hasBlockWord = containsAny(text, BLOCK_WORDS);
    const remainingMatch = REMAINING_RE.exec(text);
    const remaining = remainingMatch ? Number(remainingMatch[1]) : null;
    const spentMatch = SPENT_RE.exec(text);
    const spent = spentMatch ? Number(spentMatch[1]) : null;
    const base = {
      reply: '',
      clarification: null as string | null,
      feedback_suggestion: null as FeedbackSuggestion | null,
      availability_suggestion: [] as DayBudget[],
    };

    if (task) {
      if (hasBlockWord && !negated) {
        return {
          ...base,
          reply: `我理解为「${task.title}」目前受阻。请确认后我再记录。`,
          feedback_suggestion: {
            task_id: task.id,
            execution_status: 'blocked',
            remaining_minutes: null,
            spent_minutes: spent,
            note: '聊天提取的受阻反馈，待确认。',
            needs_clarification: false,
          },
        };
      }
      if (remaining !== null && remaining > 0) {
        return {
          ...base,
          reply: `我理解为「${task.title}」还剩 ${remaining} 分钟。请确认后我再更新进度。`,
          feedback_suggestion: {
            task_id: task.id,
            execution_status: 'partial',
            remaining_minutes: remaining,
            spent_minutes: spent,
            note: '聊天提取的部分进度，待确认。',
            needs_clarification: false,
          },
        };
      }
      if (hasDoneWord && !negated) {
        return {
          ...base,
          reply: `我理解为「${task.title}」已完成。请确认后我再更新进度。`,
          feedback_suggestion: {
            task_id: task.id,
            execution_status: 'done',
            remaining_minutes: 0,
            spent_minutes: spent,
            note: '聊天提取的完成反馈，待确认。',
            needs_clarification: false,
          },
        };
      }
      if (hasDoneWord && negated) {
        const clarification = '你说还没完成，请告诉我还剩多少分钟，我再给你准确记录。';
        return { ...base, reply: clarification, clarification };
      }
      const clarification = '我没太理解，你是想记录完成、部分进度，还是遇到困难？';
      return { ...base, reply: clarification, clarification };
    }

    if (text.includes('没时间') || text.includes('没空')) {
      const date = this.resolveDateWord(text);
      if (!date) {
        const clarification = '你说没时间，请告诉我是今天还是明天，我再给预算建议。';
        return { ...base, reply: clarification, clarification };
      }
      return {
        ...base,
        reply: `我会建议把 ${date} 的可用时间调整为 0 分钟，请确认后我再更新。`,
        availability_suggestion: [{ date, available_minutes: 0 }],
      };
    }
    if (text.includes('加时间') || text.includes('增加') || text.includes('预算')) {
      const clarification = '请告诉我想把哪一天调整为多少分钟，我再给建议。';
      return { ...base, reply: clarification, clarification };
    }
    if (
      text.includes('怎么') ||
      text.includes('吗') ||
      text.includes('？') ||
      text.includes('?')
    ) {
      return {
        ...base,
        reply: '我需要先确认一下。',
        clarification: '为了准确帮你，请告诉我具体指哪一项任务。',
      };
    }
    return {
      ...base,
      reply: '收到。我可以帮你记录进度、调整预算或重新安排计划，告诉我具体要做什么即可。',
    };
  }

  private resolveDateWord(text: string): string | null {
    const today = this.today();
    if (text.includes('今天')) return today;
    if (text.includes('明天')) return addDays(today, 1);
    return null;
  }

  async sendMessage(input: ChatInput): Promise<ApiEnvelope<ChatTurn>> {
    await this.latency();
    this.requireAuth();
    if (!input.goal_id) {
      throw new ApiError(0, {
        code: 'GOAL_REQUIRED',
        message: '请先选择或创建一个目标,再发送消息。',
      });
    }
    const goal = this.findGoal(input.goal_id);
    this.checkRevision(input.base_revision);

    let task: Task | null = null;
    if (input.task_id) {
      task =
        this.tasks.find((t) => t.id === input.task_id && t.goal_id === goal.id) ?? null;
      if (!task) {
        fail(404, 'NOT_FOUND', '聊天引用的任务不存在。', { task_id: input.task_id });
      }
    }

    const understood = this.understand(task, input.text);
    const store = this.settings.store_conversation_history;
    if (store) {
      this.messages.push({
        id: newId(),
        goal_id: goal.id,
        role: 'user',
        content: input.text,
        created_at: this.stamp(),
      });
      this.messages.push({
        id: newId(),
        goal_id: goal.id,
        role: 'assistant',
        content: understood.reply,
        created_at: this.stamp(),
      });
    }

    const turn: ChatTurn = {
      reply: understood.reply,
      clarification: understood.clarification,
      feedback_suggestion: understood.feedback_suggestion,
      availability_suggestion: understood.availability_suggestion,
      proposal_id: null,
      history_stored: store,
    };
    return this.wrap(turn);
  }

  // ---------------------------------------------------------------- 日历与变更

  async getCalendar(
    goalId: string,
    from: string,
    to: string,
  ): Promise<ApiEnvelope<CalendarData>> {
    await this.latency();
    this.requireAuth();
    this.findGoal(goalId);
    if (from > to) fail(422, 'VALIDATION_ERROR', 'from 必须不晚于 to。');
    const total = diffDays(from, to) + 1;
    if (total > 62) fail(422, 'VALIDATION_ERROR', '日历区间最多 62 天。');

    const byDate = new Map<string, Task[]>();
    for (const task of this.tasks) {
      if (task.goal_id !== goalId || !task.scheduled_date) continue;
      byDate.set(task.scheduled_date, [
        ...(byDate.get(task.scheduled_date) ?? []),
        { ...task },
      ]);
    }

    const days: CalendarDay[] = [];
    for (let offset = 0; offset < total; offset += 1) {
      const date = addDays(from, offset);
      const budget = this.availability.find((d) => d.date === date);
      const available = budget ? budget.available_minutes : 0;
      // 共享预算按整个工作区核算，不只是当前目标。
      let planned = 0;
      let hasUnknown = false;
      for (const task of this.tasks) {
        if (task.scheduled_date !== date || task.execution_status === 'done') continue;
        if (task.remaining_minutes === null) hasUnknown = true;
        else planned += task.remaining_minutes;
      }
      days.push({
        date,
        available_minutes: available,
        workspace_planned_remaining_minutes: planned,
        tasks: byDate.get(date) ?? [],
        has_capacity_conflict: planned > available || hasUnknown,
      });
    }

    return this.wrap({
      from,
      to,
      goal_id: goalId,
      days,
      unscheduled_tasks: this.tasks
        .filter(
          (t) =>
            t.goal_id === goalId &&
            t.execution_status !== 'done' &&
            t.scheduled_date === null,
        )
        .map((t) => ({ ...t })),
    });
  }

  async listChanges(goalId: string): Promise<ApiEnvelope<ChangeRecord[]>> {
    await this.latency();
    this.requireAuth();
    this.findGoal(goalId);
    const changes = this.changes
      .filter((c) => c.goal_id === goalId)
      .slice()
      .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
      .map((c) => ({ ...c }) as unknown as ChangeRecord);
    return this.wrap(changes);
  }

  // ---------------------------------------------------------------- 设置与模型配置

  async getSettings(): Promise<ApiEnvelope<WorkspaceSettings>> {
    await this.latency();
    this.requireAuth();
    return this.wrap(this.settingsView());
  }

  async patchSettings(input: SettingsPatch): Promise<ApiEnvelope<WorkspaceSettings>> {
    await this.latency();
    this.requireAuth();

    if (input.store_conversation_history !== undefined) {
      this.settings.store_conversation_history = input.store_conversation_history;
    }
    if (input.custom_config_id !== undefined) {
      if (
        input.custom_config_id !== null &&
        !this.modelConfigs.some((c) => c.id === input.custom_config_id)
      ) {
        fail(404, 'NOT_FOUND', '自定义模型配置不存在。', {
          config_id: input.custom_config_id,
        });
      }
      this.settings.custom_config_id = input.custom_config_id;
    }
    if (input.model_source === 'custom') {
      if (!input.confirm_external_processing) {
        fail(422, 'VALIDATION_ERROR', '切换到自定义服务需 confirm_external_processing=true。');
      }
      if (!this.settings.custom_config_id) {
        fail(422, 'VALIDATION_ERROR', '尚未指定可用的自定义模型配置。');
      }
      const config = this.modelConfigs.find((c) => c.id === this.settings.custom_config_id);
      if (!config || config.last_test_status !== 'passed') {
        fail(409, 'CUSTOM_NOT_READY', '请先通过连接测试，再启用自定义模型。', {
          config_id: this.settings.custom_config_id,
        });
      }
      this.settings.model_source = 'custom';
    } else if (input.model_source === 'agentarts') {
      this.settings.model_source = 'agentarts';
    }

    this.change(
      null,
      'settings_changed',
      `工作区设置已更新，模型来源：${this.settings.model_source}；聊天留存：${this.settings.store_conversation_history}`,
      0,
    );
    return this.wrap(this.settingsView());
  }

  async listModelConfigs(): Promise<ApiEnvelope<ModelConfig[]>> {
    await this.latency();
    this.requireAuth();
    return this.wrap(this.modelConfigs.map((c) => ({ ...c })));
  }

  async createModelConfig(
    input: ModelConfigCreate,
  ): Promise<ApiEnvelope<ModelConfig>> {
    await this.latency();
    this.requireAuth();
    if (!input.name || !input.base_url || !input.model || !input.api_key) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。');
    }
    if (!/^https?:\/\/[^\s/]+/.test(input.base_url)) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。', { field: 'base_url' });
    }
    const key = input.api_key;
    const config: ModelConfig = {
      id: newId(),
      name: input.name,
      base_url: input.base_url,
      model: input.model,
      has_api_key: true,
      key_hint: `已保存（尾号 ${key.slice(-4)}）`,
      last_test_status: 'never',
      last_tested_at: null,
      last_test_error: null,
      created_at: this.stamp(),
      updated_at: this.stamp(),
    };
    this.modelConfigs.push(config);
    return this.wrap({ ...config });
  }

  async patchModelConfig(
    configId: string,
    input: ModelConfigPatch,
  ): Promise<ApiEnvelope<ModelConfig>> {
    await this.latency();
    this.requireAuth();
    const config = this.findModelConfig(configId);
    if (input.api_key === '') {
      fail(422, 'VALIDATION_ERROR', 'API Key 不能为空字符串；省略则保留原值。');
    }
    if (input.base_url !== undefined && !/^https?:\/\/[^\s/]+/.test(input.base_url)) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。', { field: 'base_url' });
    }

    const criticalChanged =
      input.base_url !== undefined || input.model !== undefined || input.api_key !== undefined;
    if (input.name !== undefined) config.name = input.name;
    if (input.base_url !== undefined) config.base_url = input.base_url;
    if (input.model !== undefined) config.model = input.model;
    if (input.api_key !== undefined) {
      config.has_api_key = true;
      config.key_hint = `已保存（尾号 ${input.api_key.slice(-4)}）`;
    }
    if (criticalChanged) {
      config.last_test_status = 'never';
      config.last_tested_at = null;
      config.last_test_error = null;
      if (this.settings.model_source === 'custom' && this.settings.custom_config_id === config.id) {
        this.resetToDefaultProvider();
      }
    }
    config.updated_at = this.stamp();
    return this.wrap({ ...config });
  }

  async deleteModelConfig(configId: string): Promise<ApiEnvelope<WorkspaceSettings>> {
    await this.latency();
    this.requireAuth();
    const config = this.findModelConfig(configId);
    if (this.settings.custom_config_id === config.id) {
      this.resetToDefaultProvider();
    }
    this.modelConfigs = this.modelConfigs.filter((c) => c.id !== config.id);
    return this.wrap(this.settingsView());
  }

  async testModelConfig(configId: string): Promise<ApiEnvelope<ModelTestResult>> {
    await this.latency();
    this.requireAuth();
    const config = this.findModelConfig(configId);
    if (!config.has_api_key) {
      fail(422, 'VALIDATION_ERROR', '该配置缺少 API Key。');
    }
    // 模拟模式不联网：按确定性规则判定，绝不伪造「已连通真实平台」。
    const reachable = /^https?:\/\/[^\s/]+/.test(config.base_url) && config.model.length > 0;
    const testedAt = this.stamp();
    config.last_tested_at = testedAt;
    config.last_test_status = reachable ? 'passed' : 'failed';
    config.last_test_error = reachable ? null : '连接测试失败：请检查 base_url 与 model。';
    return this.wrap({
      config_id: config.id,
      status: reachable ? 'passed' : 'failed',
      message: reachable ? '连接测试通过。' : '连接测试失败：请检查 base_url 与 model。',
      latency_ms: reachable ? 120 : 0,
      tested_at: testedAt,
    });
  }

  // ---------------------------------------------------------------- 工作区导出与清空

  async exportWorkspace(): Promise<Record<string, unknown>> {
    await this.latency();
    this.requireAuth();
    return {
      schema_version: '1.1.0',
      exported_at: this.stamp(),
      timezone: TIMEZONE,
      goals: this.goals.map((g) => ({ ...g })),
      tasks: this.tasks.map((t) => ({ ...t })),
      availability: this.availability.map((d) => ({ ...d })),
      feedback: this.feedbacks.map((f) => ({ ...f })),
      proposals: this.proposals.map((p) => ({ ...p })),
      // 后端导出只带目标维度的变更记录（goal_id 非空），全局事件不计入。
      changes: this.changes
        .filter((c) => c.goal_id !== null)
        .map((c) => ({
          id: c.id,
          goal_id: c.goal_id,
          action: c.action,
          summary: c.summary,
          revision: c.revision,
          created_at: c.created_at,
        })),
      messages: this.messages.map((m) => ({ ...m })),
      experiences: this.experiences.map((e) => ({ ...e })),
      preferences: {
        model_source: this.settings.model_source,
        store_conversation_history: this.settings.store_conversation_history,
      },
    };
  }

  async clearWorkspaceData(input: ClearInput): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    if (input.confirm_text.trim() !== '清除') {
      fail(422, 'CONFIRM_TEXT_MISMATCH', '确认文字不匹配，请输入「清除」确认。');
    }

    if (input.scope === 'conversations') {
      this.messages = [];
      return this.wrap({ ok: true, message: '已清除聊天记录。' });
    }

    this.goals = [];
    this.tasks = [];
    this.availability = [];
    this.proposals = [];
    this.feedbacks = [];
    this.messages = [];
    this.changes = [];
    this.experiences = [];
    this.modelConfigs = [];
    this.settings = {
      ...this.settings,
      model_source: 'agentarts',
      custom_config_id: null,
      store_conversation_history: true,
      timezone: TIMEZONE,
      workspace_mode: 'single_demo_workspace',
    };
    this.bump();
    return this.wrap({ ok: true, message: '已清除全部工作区数据。' });
  }

  // ---------------------------------------------------------------- 经验

  async listExperiences(goalId?: string | null): Promise<ApiEnvelope<Experience[]>> {
    await this.latency();
    this.requireAuth();
    const list = this.experiences
      .filter((e) => !goalId || e.goal_id === goalId)
      .slice()
      .sort((a, b) => (a.created_at < b.created_at ? -1 : 1))
      .map((e) => ({ ...e }));
    return this.wrap(list);
  }

  async getExperience(id: string): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    return this.wrap({ ...this.findExperience(id) });
  }

  async createExperience(input: ExperienceCreate): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    if (input.confirm_save !== true) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。');
    }
    if (!input.title || input.title.length > 120 || !input.applicability) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。');
    }

    if (input.goal_id) {
      if (!this.goals.some((g) => g.id === input.goal_id)) {
        fail(404, 'NOT_FOUND', '关联目标不存在。', { goal_id: input.goal_id });
      }
    }
    if (input.task_id) {
      const task = this.tasks.find((t) => t.id === input.task_id);
      if (!task) fail(404, 'NOT_FOUND', '关联任务不存在。', { task_id: input.task_id });
      if (input.goal_id && task.goal_id !== input.goal_id) {
        fail(422, 'VALIDATION_ERROR', '任务不属于所选目标，来源归属不一致。');
      }
    }

    if (input.feedback_id) {
      if (!this.feedbacks.some((f) => f.id === input.feedback_id)) {
        fail(404, 'NOT_FOUND', '关联反馈不存在。', { feedback_id: input.feedback_id });
      }
    }

    const stamp = this.stamp();
    const experience: Experience = {
      id: newId(),
      goal_id: input.goal_id ?? null,
      task_id: input.task_id ?? null,
      feedback_id: input.feedback_id ?? null,
      title: input.title,
      situation: input.situation,
      applicability: input.applicability,
      lesson: input.lesson,
      limitations: input.limitations,
      lifecycle_status: 'confirmed',
      evidence_status: input.evidence_status,
      outcome: input.outcome,
      hypothesis_status: 'unverified',
      enabled: false,
      reference_count: 0,
      source_refs: [...input.source_refs],
      facts: input.facts.map((f) => ({ ...f })),
      cause_hypotheses: input.cause_hypotheses.map((h) => ({ ...h })),
      trial: input.trial,
      observations: input.observations.map((o) => ({ ...o })),
      observed_at: null,
      created_at: stamp,
      updated_at: stamp,
    };
    this.experiences.unshift(experience);
    this.bump();
    this.change(experience.goal_id, 'experience_saved', `经验已保存：${experience.title}`, 0);
    return this.wrap({ ...experience });
  }

  async patchExperience(
    id: string,
    input: ExperiencePatch,
  ): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const experience = this.findExperience(id);

    for (const [key, value] of Object.entries(input)) {
      if (key === 'base_revision' || key === 'trial') continue;
      if (value === null) {
        fail(422, 'VALIDATION_ERROR', '经验字段不能置空为 null；请使用空文本或空列表。');
      }
    }

    const targetLifecycle = input.lifecycle_status ?? experience.lifecycle_status;
    if (input.enabled === true && targetLifecycle !== 'confirmed') {
      fail(
        409,
        'EXPERIENCE_NOT_CONFIRMED',
        '仅已确认（confirmed）经验可启用；停用状态请先恢复确认。',
        { lifecycle_status: targetLifecycle },
      );
    }

    const fields = [
      'title',
      'situation',
      'applicability',
      'lesson',
      'limitations',
      'facts',
      'cause_hypotheses',
      'trial',
      'observations',
      'source_refs',
      'lifecycle_status',
      'evidence_status',
      'outcome',
      'hypothesis_status',
      'enabled',
    ] as const;
    for (const field of fields) {
      const value = input[field];
      if (value !== undefined) {
        (experience as unknown as Record<string, unknown>)[field] = value;
      }
    }
    if (experience.lifecycle_status === 'inactive') {
      experience.enabled = false;
    }
    experience.updated_at = this.stamp();
    this.bump();
    this.change(
      experience.goal_id,
      'experience_updated',
      `经验已更正：${experience.title}`,
      0,
    );
    return this.wrap({ ...experience });
  }

  async deleteExperience(
    id: string,
    baseRevision: number,
  ): Promise<ApiEnvelope<Ack>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(baseRevision);
    const experience = this.findExperience(id);
    this.experiences = this.experiences.filter((e) => e.id !== id);
    this.bump();
    this.change(
      experience.goal_id,
      'experience_deleted',
      `经验已删除：${experience.title}`,
      0,
    );
    return this.wrap({ ok: true, message: '经验已删除。' });
  }

  async addObservation(
    id: string,
    input: ObservationInput,
  ): Promise<ApiEnvelope<Experience>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const experience = this.findExperience(id);
    if (!input.observation || input.observation.length > 1000) {
      fail(422, 'VALIDATION_ERROR', '输入或候选不合法。');
    }

    const refs =
      input.source_refs && input.source_refs.length > 0 ? [...input.source_refs] : ['query'];
    const stamp = this.stamp();
    experience.observations = [
      ...experience.observations,
      { statement: input.observation, source_refs: refs },
    ];
    experience.evidence_status = 'user_reported_observation';
    experience.outcome = input.outcome;
    experience.observed_at = stamp;
    experience.updated_at = stamp;
    this.bump();
    this.change(
      experience.goal_id,
      'experience_observed',
      `经验已补充观察：${experience.title}`,
      0,
    );
    return this.wrap({ ...experience });
  }

  async runReview(goalId: string, input: ReviewInput): Promise<ApiEnvelope<ReviewResponse>> {
    await this.latency();
    this.requireAuth();
    this.checkRevision(input.base_revision);
    const goal = this.findGoal(goalId);

    let tasks = this.tasks
      .filter((t) => t.goal_id === goal.id)
      .slice()
      .sort((a, b) => {
        const left = a.scheduled_date ?? '';
        const right = b.scheduled_date ?? '';
        if (left === right) return a.id < b.id ? -1 : 1;
        return left < right ? -1 : 1;
      });
    if (input.task_id) {
      const task = this.tasks.find(
        (t) => t.id === input.task_id && t.goal_id === goal.id,
      );
      if (!task) {
        fail(404, 'NOT_FOUND', '复盘引用的任务不存在。', { task_id: input.task_id });
      }
      tasks = [task];
    }

    const facts: SourceStatement[] = tasks.map((task) => ({
      statement: `任务「${task.title}」状态 ${task.execution_status}，剩余 ${
        task.remaining_minutes === null ? '未知' : task.remaining_minutes
      }。`,
      source_refs: [task.id],
    }));

    // 与后端 services/experiences.py 的 _mock_review 一致：只给已确认事实，
    // 不给原因假设、试探动作或观察草案，避免 mock 比真实后端"更丰富"。

    const isSave = containsAny(input.text, SAVE_HINTS);
    const isObserved = containsAny(input.text, OBSERVED_HINTS);
    const suggestion = isSave
      ? {
          title: `${goal.title}的改进方法`,
          applicable_when: '与当前情境相似时。',
          lesson: '待确认后补充方法总结。',
          limitations: isObserved
            ? '仅一次自报，不能证明因果或长期有效。'
            : '尚未尝试，效果待观察。',
          evidence_status: isObserved
            ? ('user_reported_observation' as const)
            : ('pending_observation' as const),
          source_refs: ['query'],
        }
      : null;

    const review: Review = {
      facts,
      cause_hypotheses: [],
      trial: null,
      observations: [],
    };

    // 后端 _mock_review 在确定性 mock 下不返回已确认经验引用。
    const references: ReviewResponse['experience_references'] = [];

    return this.wrap({
      reply: '我按当前已确认事实做了复盘，经验需你明确确认后才会保存。',
      questions:
        facts.length === 0 ? ['请先告诉我具体要复盘哪项任务或反馈。'] : [],
      review,
      experience_suggestion: suggestion,
      experience_references: references,
    });
  }
}

export const MOCK_PASSWORD_HINT = MOCK_PASSWORD;
export { toDateStr } from './format';
