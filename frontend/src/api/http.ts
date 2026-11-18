import type {
  AcceptInput,
  ApiEnvelope,
  AvailabilityPatch,
  CalendarData,
  ChangeRecord,
  ChatInput,
  ChatTurn,
  Dashboard,
  DayBudget,
  FeedbackInput,
  FeedbackRecord,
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
  RejectInput,
  SessionState,
  SettingsPatch,
  WorkspaceSettings,
} from './types';
import { ApiError } from './errors';
import type { Backend } from './contract';
import { newId } from './format';

const BASE = '/api/v1';

/** 真实后端客户端:原生 fetch,统一处理 envelope、Idempotency-Key 与错误映射。 */
export class HttpBackend implements Backend {
  readonly simulated = false;
  readonly serverToday: string = '';

  private async request<T>(method: string, path: string, body?: unknown, idempotent = false): Promise<ApiEnvelope<T>> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (idempotent) headers['Idempotency-Key'] = newId();

    let res: Response;
    try {
      res = await fetch(`${BASE}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new ApiError(0, {
        code: 'NETWORK_ERROR',
        message: '连不上后端服务，请确认 8000 端口已经启动。',
      });
    }

    let payload: unknown;
    try {
      payload = await res.json();
    } catch {
      throw new ApiError(res.status, { code: 'BAD_RESPONSE', message: '后端返回了无法解析的响应。' });
    }

    if (!res.ok) {
      const err = payload as { error?: { code: string; message: string; details?: Record<string, unknown> } };
      if (err?.error) {
        throw new ApiError(res.status, { code: err.error.code, message: err.error.message, details: err.error.details });
      }
      throw new ApiError(res.status, { code: 'HTTP_ERROR', message: `请求失败(${res.status})。` });
    }
    return payload as ApiEnvelope<T>;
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
    return this.request<T>('DELETE', path, body);
  }

  // session
  getSession() { return this.get<SessionState>('/session'); }
  createSession(password: string) { return this.post<SessionState>('/session', { password }); }
  deleteSession() { return this.del<SessionState>('/session'); }
  getHealth() { return this.get<Health>('/health'); }

  // goals
  getDashboard() { return this.get<Dashboard>('/dashboard'); }
  async listGoals() {
    const res = await this.get<{ goals: Goal[] }>('/goals');
    return { ...res, data: res.data.goals };
  }
  async createGoal(input: GoalCreate) {
    const res = await this.post<GoalDetail>('/goals', input);
    return { ...res, data: res.data.goal };
  }
  getGoal(goalId: string) { return this.get<GoalDetail>(`/goals/${goalId}`); }
  patchGoal(goalId: string, input: GoalPatch) { return this.patch<Goal>(`/goals/${goalId}`, input); }
  patchAvailability(input: AvailabilityPatch) { return this.patch<DayBudget[]>('/availability', input); }

  // proposals
  generateProposal(goalId: string, input: ProposalGenerate) { return this.post<PlanProposal>(`/goals/${goalId}/proposals`, input); }
  getProposal(proposalId: string) { return this.get<PlanProposal>(`/proposals/${proposalId}`); }
  patchProposal(proposalId: string, input: ProposalPatch) { return this.patch<PlanProposal>(`/proposals/${proposalId}`, input); }
  async acceptProposal(proposalId: string, input: AcceptInput) {
    const res = await this.post<{ proposal: PlanProposal; goal_detail: GoalDetail }>(`/proposals/${proposalId}/accept`, input);
    return { ...res, data: res.data.proposal };
  }
  rejectProposal(proposalId: string, input: RejectInput) { return this.post<PlanProposal>(`/proposals/${proposalId}/reject`, input); }

  // feedback
  saveFeedback(taskId: string, input: FeedbackInput) { return this.post<FeedbackRecord>(`/tasks/${taskId}/feedback`, input); }

  // chat
  listMessages(goalId: string) { return this.get<Message[]>(`/goals/${goalId}/messages`); }
  sendMessage(input: ChatInput) {
    const path = input.goal_id ? `/goals/${input.goal_id}/messages` : '/goals/messages';
    return this.post<ChatTurn>(path, input);
  }

  // calendar & changes
  getCalendar(goalId: string, from: string, to: string) {
    return this.get<CalendarData>(`/calendar?goal_id=${goalId}&from=${from}&to=${to}`);
  }
  async listChanges(goalId: string) {
    const res = await this.get<{ changes: ChangeRecord[] }>(`/goals/${goalId}/changes`);
    return { ...res, data: res.data.changes };
  }

  // settings & model configs
  getSettings() { return this.get<WorkspaceSettings>('/settings'); }
  patchSettings(input: SettingsPatch) { return this.patch<WorkspaceSettings>('/settings', input); }
  listModelConfigs() { return this.get<ModelConfig[]>('/model-configs'); }
  createModelConfig(input: ModelConfigCreate) { return this.post<ModelConfig>('/model-configs', input); }
  patchModelConfig(configId: string, input: ModelConfigPatch) { return this.patch<ModelConfig>(`/model-configs/${configId}`, input); }
  deleteModelConfig(configId: string) { return this.del<null>(`/model-configs/${configId}`); }
  testModelConfig(configId: string) { return this.post<ModelTestResult>(`/model-configs/${configId}/test`, {}); }

  // workspace
  exportWorkspace() { return this.get<Record<string, unknown>>('/workspace/export'); }
  clearWorkspaceData() { return this.del<null>('/workspace/data'); }
}

// 让 Meta 类型在打包时保持引用,避免 tree-shaking 误删(显式导出供测试用)。
export type { Meta };
