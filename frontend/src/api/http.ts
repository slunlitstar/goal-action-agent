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
  Meta,
  ModelConfig,
  ModelConfigCreate,
  ModelConfigPatch,
  ModelTestResult,
  PlanProposal,
  ProposalGenerate,
  ProposalPatch,
  RejectInput,
  SessionState,
  SettingsPatch,
  Task,
  TaskPatch,
  WorkspaceSettings,
} from './types';
import { ApiError } from './errors';
import type { Backend } from './contract';
import { newId } from './format';

const BASE = '/api/v1';

/**
 * 真实后端客户端。
 *
 * wire 格式严格服从 docs/handoff/contracts/openapi.json:
 * 成功 { data, meta },失败 { error, meta };各接口的 data 结构并不统一
 * (有的直接是实体、有的是 { goal } / { goals } / { days } / { configs } 包一层、
 * 导出接口则没有外层信封),归一化统一在本文件里做,页面只面对稳定形状。
 */
export class HttpBackend implements Backend {
  readonly simulated = false;
  readonly serverToday: string = '';

  /**
   * 同一个操作(方法 + 路径 + body 完全一致)在重试时复用同一个幂等键,
   * 成功后清掉。这样网络抖动或用户连点重试不会被后端当成两次新写入,
   * 而真正的新操作(内容变了)自然换键。
   */
  private pendingKeys = new Map<string, string>();

  private opSignature(method: string, path: string, body?: unknown): string {
    return `${method} ${path} ${body === undefined ? '' : JSON.stringify(body)}`;
  }

  private async send(method: string, path: string, body?: unknown, idempotent = false): Promise<Response> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idempotent) {
      const sig = this.opSignature(method, path, body);
      let key = this.pendingKeys.get(sig);
      if (!key) {
        key = newId();
        this.pendingKeys.set(sig, key);
      }
      headers['Idempotency-Key'] = key;
    }
    try {
      return await fetch(`${BASE}${path}`, {
        method,
        headers,
        credentials: 'same-origin',
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, {
        code: 'NETWORK_ERROR',
        message: '连不上后端服务，请确认 8000 端口已经启动。',
      });
    }
  }

  private async parse(res: Response): Promise<unknown> {
    if (res.status === 204) return null;
    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      throw new ApiError(res.status, { code: 'BAD_RESPONSE', message: '后端返回了无法解析的响应。' });
    }
    if (!res.ok) {
      const err = (payload as { error?: { code: string; message: string; details?: Record<string, unknown> } })?.error;
      if (err) {
        throw new ApiError(res.status, { code: err.code, message: err.message, details: err.details });
      }
      throw new ApiError(res.status, { code: 'HTTP_ERROR', message: `请求失败(${res.status})。` });
    }
    return payload;
  }

  private async request<T>(method: string, path: string, body?: unknown, idempotent = false): Promise<ApiEnvelope<T>> {
    const sig = this.opSignature(method, path, body);
    try {
      const res = await this.send(method, path, body, idempotent);
      const data = (await this.parse(res)) as ApiEnvelope<T>;
      // 成功或明确的业务拒绝(4xx)都算这次操作已完成,清掉键;
      // 只有网络失败、429、5xx 才保留,允许用同一个键重试。
      this.pendingKeys.delete(sig);
      return data;
    } catch (err) {
      const status = err instanceof ApiError ? err.status : 0;
      const keep = status === 0 || status === 429 || status >= 500;
      if (!keep) this.pendingKeys.delete(sig);
      throw err;
    }
  }

  private get<T>(path: string): Promise<ApiEnvelope<T>> {
    return this.request<T>('GET', path);
  }
  private post<T>(path: string, body: unknown, idempotent = true): Promise<ApiEnvelope<T>> {
    return this.request<T>('POST', path, body, idempotent);
  }
  private patch<T>(path: string, body: unknown, idempotent = true): Promise<ApiEnvelope<T>> {
    return this.request<T>('PATCH', path, body, idempotent);
  }
  private del<T>(path: string, body?: unknown): Promise<ApiEnvelope<T>> {
    // 契约里三个 DELETE 都要求 Idempotency-Key(header, required)
    return this.request<T>('DELETE', path, body, true);
  }

  // session
  getSession() { return this.get<SessionState>('/session'); }
  createSession(password: string) { return this.post<SessionState>('/session', { password }); }
  deleteSession() { return this.del<Ack>('/session'); }
  getHealth() { return this.get<Health>('/health'); }

  // goals
  getDashboard() { return this.get<Dashboard>('/dashboard'); }

  async listGoals() {
    const res = await this.get<{ goals: Goal[] }>('/goals');
    return { ...res, data: res.data.goals };
  }

  /** POST /goals 返回 GoalDetail(不是 Goal 数组),这里统一成 Goal。 */
  async createGoal(input: GoalCreate) {
    const res = await this.post<GoalDetail>('/goals', input);
    return { ...res, data: res.data.goal };
  }

  getGoal(goalId: string) { return this.get<GoalDetail>(`/goals/${goalId}`); }

  /** PATCH /goals/{id} 的 data 是 GoalDetail,不是 Goal。 */
  patchGoal(goalId: string, input: GoalPatch) { return this.patch<GoalDetail>(`/goals/${goalId}`, input); }
  deleteDraft(goalId: string, input: DeleteDraftInput) { return this.del<Ack>(`/goals/${goalId}/draft`, input); }

  /** PATCH /availability 的 data 是 { days },这里摊平成 DayBudget[]。 */
  async patchAvailability(input: AvailabilityPatch) {
    const res = await this.patch<{ days: DayBudget[] }>('/availability', input);
    return { ...res, data: res.data.days };
  }

  // proposals
  generateProposal(goalId: string, input: ProposalGenerate) {
    return this.post<PlanProposal>(`/goals/${goalId}/proposals`, input);
  }
  getProposal(proposalId: string) { return this.get<PlanProposal>(`/proposals/${proposalId}`); }
  patchProposal(proposalId: string, input: ProposalPatch) {
    return this.patch<PlanProposal>(`/proposals/${proposalId}`, input);
  }
  async acceptProposal(proposalId: string, input: AcceptInput) {
    const res = await this.post<{ proposal: PlanProposal; goal_detail: GoalDetail }>(
      `/proposals/${proposalId}/accept`,
      input,
    );
    return { ...res, data: res.data.proposal };
  }
  rejectProposal(proposalId: string, input: RejectInput) {
    return this.post<PlanProposal>(`/proposals/${proposalId}/reject`, input);
  }

  // feedback
  patchTask(taskId: string, input: TaskPatch) { return this.patch<Task>(`/tasks/${taskId}`, input); }

  /** POST /tasks/{id}/feedback 的 data 是 { feedback, task },这里取 feedback。 */
  async saveFeedback(taskId: string, input: FeedbackInput) {
    const res = await this.post<{ feedback: FeedbackRecord; task: unknown }>(`/tasks/${taskId}/feedback`, input);
    return { ...res, data: res.data.feedback };
  }

  // chat
  async listMessages(goalId: string) {
    const res = await this.get<{ messages: Message[]; store_conversation_history: boolean }>(
      `/goals/${goalId}/messages`,
    );
    return { ...res, data: res.data.messages, store_conversation_history: res.data.store_conversation_history };
  }

  /** goal_id 只走路径,不进请求体(ChatInput 里没有 goal_id 字段)。 */
  sendMessage(input: ChatInput) {
    const { goal_id, ...body } = input;
    if (!goal_id) {
      return Promise.reject(
        new ApiError(0, { code: 'GOAL_REQUIRED', message: '请先选择或创建一个目标,再发送消息。' }),
      );
    }
    return this.post<ChatTurn>(`/goals/${goal_id}/messages`, body);
  }

  // calendar & changes
  getCalendar(goalId: string, from: string, to: string) {
    const q = new URLSearchParams({ goal_id: goalId, from, to });
    return this.get<CalendarData>(`/calendar?${q.toString()}`);
  }
  async listChanges(goalId: string) {
    const res = await this.get<{ changes: ChangeRecord[] }>(`/goals/${goalId}/changes`);
    return { ...res, data: res.data.changes };
  }

  // settings & model configs
  getSettings() { return this.get<WorkspaceSettings>('/settings'); }
  patchSettings(input: SettingsPatch) { return this.patch<WorkspaceSettings>('/settings', input); }

  async listModelConfigs() {
    const res = await this.get<{ configs: ModelConfig[] }>('/model-configs');
    return { ...res, data: res.data.configs };
  }
  createModelConfig(input: ModelConfigCreate) {
    // wire 上 api_key 是必填字符串,没填就送空串。
    return this.post<ModelConfig>('/model-configs', { ...input, api_key: input.api_key ?? '' });
  }
  patchModelConfig(configId: string, input: ModelConfigPatch) {
    return this.patch<ModelConfig>(`/model-configs/${configId}`, input);
  }
  /** DELETE /model-configs/{id} 的 data 是 Settings,用来刷新当前服务选择。 */
  deleteModelConfig(configId: string) { return this.del<WorkspaceSettings>(`/model-configs/${configId}`); }
  testModelConfig(configId: string) {
    return this.post<ModelTestResult>(`/model-configs/${configId}/test`, { confirm_test_call: true });
  }

  // workspace
  /** 导出接口直接返回 DataExport 顶层对象,没有 { data, meta } 信封。 */
  async exportWorkspace(): Promise<Record<string, unknown>> {
    const res = await this.send('GET', '/workspace/export');
    return (await this.parse(res)) as Record<string, unknown>;
  }
  clearWorkspaceData(input: ClearInput) {
    const { scope, ...body } = input;
    return this.del<Ack>(`/workspace/data?scope=${encodeURIComponent(scope)}`, body);
  }

  // experiences（草案路由：与后端契约定稿后可能调整路径与字段）
  async listExperiences(goalId?: string | null) {
    const q = goalId ? `?goal_id=${encodeURIComponent(goalId)}` : '';
    const res = await this.get<{ experiences: Experience[] }>(`/experiences${q}`);
    return { ...res, data: res.data.experiences };
  }
  async getExperience(id: string) {
    const res = await this.get<{experience: Experience}>(`/experiences/${id}`);
    return {...res, data: res.data.experience};
  }
  async createExperience(input: ExperienceCreate) {
    const res = await this.post<{experience: Experience}>('/experiences', input);
    return {...res, data: res.data.experience};
  }
  async patchExperience(id: string, input: ExperiencePatch) {
    const res = await this.patch<{experience: Experience}>(`/experiences/${id}`, input);
    return {...res, data: res.data.experience};
  }
  deleteExperience(id: string, baseRevision: number) {
    return this.del<Ack>(`/experiences/${id}?base_revision=${baseRevision}`);
  }
  runReview(goalId: string, input: ReviewInput) {
    return this.post<ReviewResponse>(`/goals/${goalId}/reviews`, input);
  }
  async addObservation(id: string, input: ObservationInput) {
    const res = await this.post<{experience: Experience}>(`/experiences/${id}/observations`, input);
    return {...res, data: res.data.experience};
  }
}

// 让 Meta 类型在打包时保持引用,避免 tree-shaking 误删(显式导出供测试用)。
export type { Meta };
