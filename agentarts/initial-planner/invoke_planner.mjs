/** Minimal Managed Agents InvokeChat probe. Node 24; no dependencies. */
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {getCase} from './cases.mjs';

export class ProbeError extends Error {}
const MAX_TEXT = 1_048_576;

export function makeRequest({endpoint, agentName, apiKey, input, sessionId = randomUUID()}) {
  let origin;
  try { origin = new URL(endpoint); } catch { throw new ProbeError('请配置真实AGENTARTS_ENDPOINT'); }
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.search || origin.hash ||
      origin.port || (origin.pathname !== '/' && origin.pathname !== '') ||
      !['huaweicloud-agentarts.com', 'myhuaweicloud.com'].some(domain => origin.hostname.endsWith(`.${domain}`))) {
    throw new ProbeError('ENDPOINT须为控制台提供的华为云HTTPS访问域名，不含路径、端口、凭据或查询参数');
  }
  if (!/^[a-z][a-z0-9-]{0,38}[a-z0-9]$/.test(agentName ?? '')) throw new ProbeError('Agent名称格式错误');
  if (!apiKey || /\s/.test(apiKey) || apiKey.startsWith('Bearer')) throw new ProbeError('请配置入站API Key原值，不加Bearer前缀');
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(sessionId)) throw new ProbeError('Session ID格式错误');
  return {
    url: `${origin.origin}/runtimes/managed-${agentName}/invocations/v1/chat/completions`,
    sessionId,
    options: {
      method: 'POST', redirect: 'error',
      headers: {
        'Content-Type': 'application/json', Accept: 'text/event-stream',
        Authorization: `Bearer ${apiKey}`, 'X-Hw-Agentarts-Session-Id': sessionId,
      },
      body: JSON.stringify({query: JSON.stringify(input)}),
    },
  };
}

/** SSE framing survives arbitrary UTF-8/network chunk boundaries; incomplete EOF frames are discarded. */
export async function* parseSSE(body) {
  const decoder = new TextDecoder('utf-8', {fatal: true});
  let buffer = '', event = '', data = [], bytes = 0;
  for await (const chunk of body) {
    bytes += chunk.byteLength;
    if (bytes > 4 * MAX_TEXT) throw new ProbeError('响应流超过诊断脚本大小限制');
    buffer += decoder.decode(chunk, {stream: true});
    let newline;
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, '');
      buffer = buffer.slice(newline + 1);
      if (line === '') {
        if (data.length) yield {event, data: data.join('\n')};
        event = ''; data = [];
      } else if (!line.startsWith(':')) {
        const colon = line.indexOf(':');
        const field = colon < 0 ? line : line.slice(0, colon);
        const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        if (field === 'data') data.push(value);
      }
    }
  }
  decoder.decode();
}

export async function collectResponse(response) {
  if (!response.ok) throw new ProbeError(`平台HTTP错误：${response.status}；未输出原始错误正文以避免泄露凭据`);
  if (!response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
    throw new ProbeError('平台未返回SSE，请核对访问域名与InvokeChat路径');
  }
  if (!response.body) throw new ProbeError('平台响应为空');
  let text = '', usage = null, requestId = null;
  const counts = {};
  for await (const frame of parseSSE(response.body)) {
    let data;
    try { data = JSON.parse(frame.data); } catch { throw new ProbeError('平台SSE数据不是合法JSON'); }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ProbeError('平台SSE数据结构错误');
    const event = frame.event || data.event_type;
    if (frame.event && data.event_type && frame.event !== data.event_type) throw new ProbeError('SSE事件类型不一致');
    counts[event] = (counts[event] ?? 0) + 1;
    if (typeof data.request_id === 'string') requestId = data.request_id;
    if (event === 'chat.error') throw new ProbeError('平台返回chat.error，本轮生成失败');
    if (['chat.interrupt_result', 'chat.ask_user_question', 'chat.invocation_paused'].includes(event)) {
      throw new ProbeError('平台中断或等待交互；当前诊断脚本只支持一次请求生成候选JSON');
    }
    if (['chat.tool_call', 'chat.tool_update', 'chat.tool_result'].includes(event)) {
      throw new ProbeError('平台触发工具事件，请核对Agent内置工具及Skill均为空；客户端不自动批准任何操作');
    }
    if (event === 'chat.delta') {
      if (typeof data.content !== 'string') throw new ProbeError('chat.delta缺少文本content');
      text += data.content;
      if (text.length > MAX_TEXT) throw new ProbeError('候选文本过长');
    }
    if (event === 'chat.usage_summary') {
      // 仅收集白名单统计字段，不打印模型推理、原始事件或错误消息。
      usage = Object.fromEntries(['input_tokens', 'output_tokens', 'total_tokens'].filter(
        key => Number.isInteger(data.usage?.[key]) && data.usage[key] >= 0,
      ).map(key => [key, data.usage[key]]));
    }
    if (event === 'chat.final') {
      if (data.is_complete === false) throw new ProbeError('chat.final标记未完成');
      // 官方示例final.content为空，必须保留已累积的delta；非空final为本轮完整响应。
      if (typeof data.content === 'string' && data.content.trim()) text = data.content;
      if (!text.trim() || text.length > MAX_TEXT) throw new ProbeError('最终候选文本为空或过长');
      return {text, usage, request_id: requestId, event_counts: counts};
    }
    // 忽略keepalive、处理状态和chat.reasoning；不将推理内容拼进计划。
  }
  throw new ProbeError('响应流结束但未收到chat.final；不能把部分输出当成功');
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function fields(value, keys) {
  if (!isObject(value) || Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) {
    throw new ProbeError('候选字段缺失或存在未约定字段');
  }
}
function isoDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
const nonempty = value => typeof value === 'string' && value.trim().length > 0;
export function validateCandidate(text, input) {
  let raw = text.trim(), hadFence = false;
  const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/i.exec(raw);
  if (fenced) { raw = fenced[1]; hadFence = true; }
  let result;
  try { result = JSON.parse(raw); } catch { throw new ProbeError('模型最终回复无法解析为单个JSON对象'); }
  fields(result, ['outcome', 'summary', 'reasons', 'questions', 'tasks']);
  if (!['feasible', 'infeasible', 'needs_clarification'].includes(result.outcome) || !nonempty(result.summary) ||
      !Array.isArray(result.reasons) || !result.reasons.every(nonempty) ||
      !Array.isArray(result.questions) || !result.questions.every(nonempty) || !Array.isArray(result.tasks)) {
    throw new ProbeError('候选类型、枚举或文本不合法');
  }
  if ((result.outcome !== 'feasible' && result.tasks.length) ||
      (result.outcome === 'feasible' && (!result.tasks.length || result.questions.length)) ||
      (result.outcome === 'needs_clarification' && !result.questions.length)) throw new ProbeError('候选分支与问题/任务不一致');
  if (result.outcome === 'infeasible' && result.questions.length) {
    throw new ProbeError('容量不足分支验收失败：infeasible的questions必须为空；不应继续追问修改硬约束');
  }
  const context = input.context;
  if (!isObject(context) || !isoDate(context.current_date) || !isoDate(context.goal?.deadline) ||
      context.current_date > context.goal.deadline || !Array.isArray(context.availability)) throw new ProbeError('输入context日期或预算错误');
  const budgets = new Map(), totals = new Map();
  for (const day of context.availability) {
    if (!isoDate(day.date) || budgets.has(day.date) || !Number.isInteger(day.available_minutes) || day.available_minutes < 0 ||
        !Number.isInteger(day.existing_occupancy_minutes) || day.existing_occupancy_minutes < 0) throw new ProbeError('输入每日预算不合法或日期重复');
    budgets.set(day.date, day);
  }
  for (const task of result.tasks) {
    fields(task, ['title', 'estimated_minutes', 'scheduled_date', 'required', 'notes']);
    if (!nonempty(task.title) || [...task.title].length > 200 || !Number.isInteger(task.estimated_minutes) ||
        task.estimated_minutes < 1 || task.estimated_minutes > 1440 || typeof task.required !== 'boolean' ||
        typeof task.notes !== 'string' || [...task.notes].length > 2000 || !isoDate(task.scheduled_date) ||
        task.scheduled_date < context.current_date || task.scheduled_date > context.goal.deadline || !budgets.has(task.scheduled_date)) {
      throw new ProbeError('任务字段、分钟数、日期或预算引用不合法');
    }
    totals.set(task.scheduled_date, (totals.get(task.scheduled_date) ?? 0) + task.estimated_minutes);
  }
  for (const [date, total] of totals) {
    const day = budgets.get(date);
    if (total + day.existing_occupancy_minutes > day.available_minutes) throw new ProbeError('候选逐日容量超限');
  }
  return {candidate: result, warnings: hadFence ? ['模型加了Markdown围栏：已兼容解析，仍需修正纯JSON输出'] : []};
}

export async function invokePlanner({endpoint, agentName, apiKey, input, fetchImpl = fetch}) {
  const request = makeRequest({endpoint, agentName, apiKey, input});
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  const started = performance.now();
  try {
    const response = await fetchImpl(request.url, {...request.options, signal: controller.signal});
    const collected = await collectResponse(response);
    const checked = validateCandidate(collected.text, input);
    return {...checked, provider: 'agentarts', simulated: false, session_id: request.sessionId,
      request_id: collected.request_id, elapsed_ms: Math.round(performance.now() - started),
      usage: collected.usage, event_counts: collected.event_counts};
  } catch (error) {
    if (controller.signal.aborted) throw new ProbeError('平台调用超过60秒，已停止等待；不自动重试');
    if (error instanceof ProbeError) throw error;
    throw new ProbeError('网络、TLS或流解析失败；未输出原始异常，请核对域名、网络及服务状态');
  } finally { clearTimeout(timer); }
}

async function main() {
  const args = process.argv.slice(2);
  const caseIndex = args.indexOf('--case');
  const caseName = caseIndex < 0 ? 'normal' : args[caseIndex + 1];
  const fixture = getCase(caseName);
  const agentName = process.env.AGENTARTS_AGENT_NAME || 'initial-planner-v1';
  if (args.includes('--dry-run')) {
    console.log(JSON.stringify({dry_run: true, network_request_sent: false, case: caseName,
      runtime_name: `managed-${agentName}`, expected_outcome: fixture.expected_outcome,
      body: {query: JSON.stringify(fixture.input)}}, null, 2));
    return;
  }
  const result = await invokePlanner({endpoint: process.env.AGENTARTS_ENDPOINT, agentName,
    apiKey: process.env.AGENTARTS_API_KEY, input: fixture.input});
  const candidate = result.candidate;
  const outcomeMatches = candidate.outcome === fixture.expected_outcome;
  const workloadMatches = caseName !== 'normal' || (
    candidate.tasks.every(task => task.required) && candidate.tasks.reduce((sum, task) => sum + task.estimated_minutes, 0) === 180);
  console.log(JSON.stringify({...result, case: caseName, case_checks: {outcome_matches: outcomeMatches,
    normal_required_minutes_match: workloadMatches, semantic_coverage: '仍需人工核对单元覆盖和新增要求'}}, null, 2));
  if (!outcomeMatches || !workloadMatches) process.exitCode = 2;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {console.error(error instanceof ProbeError ? error.message : '输入或配置错误'); process.exitCode = 1;});
}
