// 与 contracts/openapi.json 一一对应的类型定义。
// 字段名、枚举、可空性以 openapi.json 为唯一规范来源,前端不得自行增删。

export type ExecutionStatus = 'todo' | 'done' | 'partial' | 'blocked' | 'unknown';
export type GoalStatus = 'draft' | 'active';
export type ProposalKind = 'initial' | 'adjust';
export type ProposalStatus = 'pending' | 'accepted' | 'rejected';
export type ProposalOutcome = 'feasible' | 'infeasible' | 'needs_clarification';
export type ProviderName = 'none' | 'mock' | 'agentarts' | 'custom';
export type ModelSource = 'agentarts' | 'custom';
export type ModelTestStatus = 'never' | 'passed' | 'failed';
export type TaskChangeOperation = 'create' | 'update';
export type ChangeAction =
  | 'initial_plan_accepted'
  | 'adjustment_accepted'
  | 'feedback_saved'
  | 'goal_edited'
  | 'budget_edited';

export interface Meta {
  request_id: string;
  revision: number;
  provider: ProviderName;
  simulated: boolean;
  server_time: string;
}

export interface ApiEnvelope<T> {
  data: T;
  meta: Meta;
}

/** 确认类响应：DELETE /session、DELETE /workspace/data 等操作的成功回执。 */
export interface Ack {
  ok: boolean;
  message: string;
}

/** 清空工作区数据的请求体：必须带当前修订号与用户输入的确认文字；scope 走查询参数。 */
export interface ClearInput {
  base_revision: number;
  confirm_text: string;
  /** conversations=只清聊天记录；all=清空全部数据 */
  scope: 'conversations' | 'all';
}

export interface ErrorBody {
  code: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiErrorEnvelope {
  error: ErrorBody;
  meta: Meta;
}

export interface Goal {
  id: string;
  title: string;
  description: string;
  deadline: string; // YYYY-MM-DD
  status: GoalStatus;
  created_at: string;
  updated_at: string;
}

export interface Task {
  id: string;
  goal_id: string;
  title: string;
  estimated_minutes: number;
  remaining_minutes: number;
  execution_status: ExecutionStatus;
  scheduled_date: string | null; // YYYY-MM-DD
  required: boolean;
  notes: string;
}

export interface DayBudget {
  date: string; // YYYY-MM-DD
  available_minutes: number;
}

export interface FeedbackRecord {
  id: string;
  task_id: string;
  execution_status: ExecutionStatus;
  remaining_minutes: number | null;
  spent_minutes: number | null;
  note: string;
  is_correction: boolean;
  created_at: string;
}

export interface TaskChange {
  operation: TaskChangeOperation;
  task_id: string;
  before: Task | null;
  after: Task;
  reason: string;
}

export interface ValidationConflict {
  code: string;
  message: string;
  task_ids: string[];
  date?: string | null;
}

export interface Capacity {
  required_remaining_minutes: number;
  available_minutes: number;
  deficit_minutes: number;
  conflicts: ValidationConflict[];
}

export interface PlanProposal {
  id: string;
  goal_id: string;
  kind: ProposalKind;
  status: ProposalStatus;
  base_revision: number;
  summary: string;
  can_accept: boolean;
  outcome: ProposalOutcome;
  reasons: string[];
  changes: TaskChange[];
  capacity: Capacity;
  provider: ProviderName;
  created_at: string;
  applied_revision: number | null;
}

export interface ProposalSummary {
  id: string;
  goal_id: string;
  kind: ProposalKind;
  status: ProposalStatus;
  base_revision: number;
  summary: string;
  can_accept: boolean;
}

export interface CalendarDay {
  date: string;
  available_minutes: number;
  workspace_planned_remaining_minutes: number;
  tasks: Task[];
  has_capacity_conflict: boolean;
}

export interface CalendarData {
  from: string;
  to: string;
  goal_id: string;
  days: CalendarDay[];
  unscheduled_tasks: Task[];
}

export interface WorkspaceSettings {
  model_source: ModelSource;
  custom_config_id: string | null;
  store_conversation_history: boolean;
  default_provider_ready: boolean;
  default_provider_simulated: boolean;
  timezone: string;
  workspace_mode: string;
}

export interface ModelConfig {
  id: string;
  name: string;
  base_url: string;
  model: string;
  has_api_key: boolean;
  key_hint: string;
  last_test_status: ModelTestStatus;
  last_tested_at: string | null;
  last_test_error: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: string;
  goal_id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export interface FeedbackSuggestion {
  task_id: string;
  execution_status: ExecutionStatus;
  remaining_minutes: number | null;
  spent_minutes: number | null;
  note: string;
  needs_clarification: boolean;
}

export interface ChatTurn {
  reply: string;
  clarification: string | null;
  feedback_suggestion: FeedbackSuggestion | null;
  availability_suggestion: DayBudget[];
  proposal_id: string | null;
  history_stored: boolean;
  /** 草案增补：对话内复盘建议卡，用于把「事实—原因—尝试」沉淀为经验。真实后端契约定稿前可能缺失。 */
  reflection_card?: ReflectionCard | null;
}

export interface ChangeRecord {
  id: string;
  goal_id: string;
  action: ChangeAction;
  summary: string;
  revision: number;
  created_at: string;
}

export interface GoalDetail {
  goal: Goal;
  tasks: Task[];
  availability: DayBudget[];
  pending_proposals: ProposalSummary[];
}

export interface SessionState {
  authenticated: boolean;
  authentication_required: boolean;
}

export interface Dashboard {
  today: string;
  today_tasks: Task[];
  goals: Goal[];
  pending_proposals: ProposalSummary[];
  default_provider_ready: boolean;
  default_provider_simulated: boolean;
}

export interface Health {
  status: string;
  version?: string;
}

// ---- 请求体 ----

export interface GoalCreate {
  base_revision: number;
  title: string;
  description: string;
  deadline: string;
  available_minutes_by_date: DayBudget[];
  replace_existing_budget: boolean;
}

export interface GoalPatch {
  base_revision: number;
  title?: string;
  description?: string;
  deadline?: string;
}

export interface AvailabilityPatch {
  base_revision: number;
  days: DayBudget[];
}

export interface ProposalGenerate {
  base_revision: number;
  kind: ProposalKind;
  instruction?: string;
}

export interface TaskDraft {
  title: string;
  estimated_minutes: number;
  scheduled_date: string | null;
  required: boolean;
  notes: string;
}

export interface ProposalPatch {
  base_revision: number;
  initial_tasks?: TaskDraft[];
  adjustments?: { task_id: string; scheduled_date: string | null }[];
}

export interface AcceptInput {
  base_revision: number;
}

export interface RejectInput {
  reason?: string;
}

export interface FeedbackInput {
  base_revision: number;
  execution_status: ExecutionStatus;
  remaining_minutes?: number | null;
  spent_minutes?: number | null;
  note?: string;
  is_correction: boolean;
}

export interface ChatInput {
  base_revision: number;
  text: string;
  goal_id?: string | null;
  task_id?: string | null;
}

export interface SettingsPatch {
  model_source?: ModelSource;
  custom_config_id?: string | null;
  store_conversation_history?: boolean;
  /** 切换到自定义服务时确认数据会被外部处理。 */
  confirm_external_processing?: boolean;
}

export interface ModelConfigCreate {
  name: string;
  base_url: string;
  model: string;
  api_key?: string;
}

export interface ModelConfigPatch {
  name?: string;
  base_url?: string;
  model?: string;
  api_key?: string;
}

export interface ModelTestResult {
  config_id: string;
  status: 'passed' | 'failed';
  message: string;
  latency_ms: number;
  tested_at: string;
}

// ---- 经验与复盘（草案契约：字段待后端定稿，当前仅用于 Mock 界面） ----

/** 观察状态：待观察=还没试过；已观察=已有后续结果。 */
export type ObservationStatus = 'pending' | 'observed';

/** 对话内复盘建议卡：已核实事实 + 待核实原因 + 用户决定的尝试，确认后保存为经验。 */
export interface ReflectionCard {
  task_id: string | null;
  /** 已核实事实 */
  fact: string;
  /** 待核实原因（假设），可为空 */
  reason_hypothesis: string | null;
  /** 用户决定的改进尝试 */
  decision: string;
}

export interface Experience {
  id: string;
  goal_id: string | null;
  task_id: string | null;
  /** 来源，如「任务反馈」「复盘对话」 */
  source: string;
  /** 适用情境 */
  situation: string;
  /** 已核实事实 */
  fact: string;
  /** 待核实原因（假设） */
  reason_hypothesis: string | null;
  /** 用户决定的改进尝试 */
  decision: string;
  /** 后续观察描述（待观察时说明「还没试过」） */
  observation: string;
  observation_status: ObservationStatus;
  /** 停用 / 重新启用 */
  enabled: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExperienceCreate {
  goal_id: string | null;
  task_id: string | null;
  source: string;
  situation: string;
  fact: string;
  reason_hypothesis: string | null;
  decision: string;
  /** 新经验默认待观察 */
  observation_status: ObservationStatus;
  /** 新增时可选：直接录入已观察到的结果 */
  observation?: string;
}

export interface ExperiencePatch {
  base_revision: number;
  situation?: string;
  fact?: string;
  reason_hypothesis?: string | null;
  decision?: string;
  observation?: string;
  observation_status?: ObservationStatus;
  enabled?: boolean;
}
