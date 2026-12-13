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
  | 'task_edited'
  | 'goal_edited'
  | 'budget_edited'
  | 'experience_saved'
  | 'experience_updated'
  | 'experience_observed'
  | 'experience_deleted'
  | 'settings_changed';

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
  remaining_minutes: number | null;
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
  experience_references?: {experience_id:string; title:string; application_reason:string}[];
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
  review_result?: ReviewResponse | null;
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

export interface TaskPatch {
  base_revision: number;
  title: string;
}

export interface DeleteDraftInput {
  base_revision: number;
  confirm_delete: true;
}

export interface AvailabilityPatch {
  base_revision: number;
  days: DayBudget[];
}

export interface ProposalGenerate {
  use_experiences?: boolean;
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

// ---- 经验与复盘：对应后端 schemas/experience.py ----
export type EvidenceStatus = 'pending_observation' | 'user_reported_observation';
export type ExperienceOutcome = 'unknown' | 'effective' | 'ineffective' | 'neutral';
export interface SourceStatement { statement: string; source_refs: string[] }
export interface CauseHypothesis extends SourceStatement { origin: 'user_reported' | 'model_suggested' }
export interface Trial { action: string; decision: 'suggested' | 'user_decided'; source_refs: string[] }
export interface Review {
  facts: SourceStatement[]; cause_hypotheses: CauseHypothesis[];
  trial: Trial | null; observations: SourceStatement[];
}
export interface ExperienceSuggestion {
  title: string; applicable_when: string; lesson: string; limitations: string;
  evidence_status: EvidenceStatus; source_refs: string[];
}
export interface ReviewResponse {
  reply: string; questions: string[]; review: Review;
  experience_suggestion: ExperienceSuggestion | null;
  experience_references: { experience_id: string; application_reason: string }[];
}
export interface ReviewInput { base_revision: number; text: string; task_id?: string | null }
export interface Experience extends Review {
  id: string; goal_id: string | null; task_id: string | null; feedback_id: string | null;
  title: string; situation: string; applicability: string; lesson: string; limitations: string;
  lifecycle_status: 'confirmed' | 'inactive'; evidence_status: EvidenceStatus;
  outcome: ExperienceOutcome; hypothesis_status: 'unverified' | 'verified' | 'rejected';
  enabled: boolean; reference_count: number; source_refs: string[];
  observed_at: string | null; created_at: string; updated_at: string;
}
export interface ExperienceCreate extends Review {
  base_revision: number; confirm_save: true; title: string; situation: string;
  applicability: string; lesson: string; limitations: string;
  goal_id: string | null; task_id: string | null; feedback_id?: string | null; source_refs: string[];
  evidence_status: EvidenceStatus; outcome: ExperienceOutcome;
}
export type ExperiencePatch = Partial<Pick<Experience,
  'title' | 'situation' | 'applicability' | 'lesson' | 'limitations' |
  'facts' | 'cause_hypotheses' | 'trial' | 'observations' | 'source_refs' |
  'lifecycle_status' | 'evidence_status' | 'outcome' | 'hypothesis_status' | 'enabled'>> & { base_revision: number };
export interface ObservationInput {
  base_revision: number; observation: string; source_refs: string[]; outcome: ExperienceOutcome;
}
