import type {
  AcceptInput,
  Ack,
  ApiEnvelope,
  AvailabilityPatch,
  CalendarData,
  ChangeRecord,
  ChatInput,
  ChatTurn,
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
  Goal,
  GoalCreate,
  GoalDetail,
  GoalPatch,
  DeleteDraftInput,
  Health,
  Message,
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
  TaskPatch,
  WorkspaceSettings,
} from './types';

/**
 * 后端接口契约。mock 与 http 两个实现都实现这一接口,
 * 页面代码只依赖本契约,不关心数据来自内存 mock 还是真实后端。
 */
export interface Backend {
  // session
  getSession(): Promise<ApiEnvelope<SessionState>>;
  createSession(password: string): Promise<ApiEnvelope<SessionState>>;
  deleteSession(): Promise<ApiEnvelope<Ack>>;
  // health
  getHealth(): Promise<ApiEnvelope<Health>>;
  // goals
  getDashboard(): Promise<ApiEnvelope<Dashboard>>;
  listGoals(): Promise<ApiEnvelope<Goal[]>>;
  createGoal(input: GoalCreate): Promise<ApiEnvelope<Goal>>;
  getGoal(goalId: string): Promise<ApiEnvelope<GoalDetail>>;
  patchGoal(goalId: string, input: GoalPatch): Promise<ApiEnvelope<GoalDetail>>;
  deleteDraft(goalId: string, input: DeleteDraftInput): Promise<ApiEnvelope<Ack>>;
  patchAvailability(input: AvailabilityPatch): Promise<ApiEnvelope<DayBudget[]>>;
  // proposals
  generateProposal(goalId: string, input: ProposalGenerate): Promise<ApiEnvelope<PlanProposal>>;
  getProposal(proposalId: string): Promise<ApiEnvelope<PlanProposal>>;
  patchProposal(proposalId: string, input: ProposalPatch): Promise<ApiEnvelope<PlanProposal>>;
  acceptProposal(proposalId: string, input: AcceptInput): Promise<ApiEnvelope<PlanProposal>>;
  rejectProposal(proposalId: string, input: RejectInput): Promise<ApiEnvelope<PlanProposal>>;
  // tasks & feedback
  patchTask(taskId: string, input: TaskPatch): Promise<ApiEnvelope<Task>>;
  saveFeedback(taskId: string, input: FeedbackInput): Promise<ApiEnvelope<FeedbackRecord>>;
  // chat
  listMessages(goalId: string): Promise<ApiEnvelope<Message[]> & { store_conversation_history: boolean }>;
  sendMessage(input: ChatInput): Promise<ApiEnvelope<ChatTurn>>;
  // calendar & changes
  getCalendar(goalId: string, from: string, to: string): Promise<ApiEnvelope<CalendarData>>;
  listChanges(goalId: string): Promise<ApiEnvelope<ChangeRecord[]>>;
  // settings & model configs
  getSettings(): Promise<ApiEnvelope<WorkspaceSettings>>;
  patchSettings(input: SettingsPatch): Promise<ApiEnvelope<WorkspaceSettings>>;
  listModelConfigs(): Promise<ApiEnvelope<ModelConfig[]>>;
  createModelConfig(input: ModelConfigCreate): Promise<ApiEnvelope<ModelConfig>>;
  patchModelConfig(configId: string, input: ModelConfigPatch): Promise<ApiEnvelope<ModelConfig>>;
  deleteModelConfig(configId: string): Promise<ApiEnvelope<WorkspaceSettings>>;
  testModelConfig(configId: string): Promise<ApiEnvelope<ModelTestResult>>;
  // workspace
  exportWorkspace(): Promise<Record<string, unknown>>;
  clearWorkspaceData(input: ClearInput): Promise<ApiEnvelope<Ack>>;
  // experiences（草案契约：路由与字段待后端定稿，当前仅 Mock 实现）
  listExperiences(goalId?: string | null): Promise<ApiEnvelope<Experience[]>>;
  getExperience(id: string): Promise<ApiEnvelope<Experience>>;
  createExperience(input: ExperienceCreate): Promise<ApiEnvelope<Experience>>;
  patchExperience(id: string, input: ExperiencePatch): Promise<ApiEnvelope<Experience>>;
  deleteExperience(id: string, baseRevision: number): Promise<ApiEnvelope<Ack>>;
  runReview(goalId: string, input: ReviewInput): Promise<ApiEnvelope<ReviewResponse>>;
  addObservation(id: string, input: ObservationInput): Promise<ApiEnvelope<Experience>>;
  // 供页面展示"模拟模式"标识
  get simulated(): boolean;
  get serverToday(): string;
}

export type ProposalSummaryList = ProposalSummary[];
