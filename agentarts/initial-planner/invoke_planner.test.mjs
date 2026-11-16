import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRequest, collectResponse, validateCandidate, invokePlanner} from './invoke_planner.mjs';
import {getCase} from './cases.mjs';

const input = getCase().input;
const plan = () => ({outcome: 'feasible', summary: '六单元复习', reasons: ['每天一个单元'], questions: [],
  tasks: Array.from({length: 6}, (_, i) => ({title: `单元${i + 1}指定练习并核对答案`,
    estimated_minutes: 30, scheduled_date: `2026-11-${16 + i}`, required: true, notes: '做指定练习并核对答案'}))});
const event = (name, data) => `event: ${name}\r\ndata: ${JSON.stringify(data)}\r\n\r\n`;
function responseOf(text, byteSize = 7) {
  const encoded = new TextEncoder().encode(text);
  return new Response(new ReadableStream({start(controller) {
    for (let i = 0; i < encoded.length; i += byteSize) controller.enqueue(encoded.slice(i, i + byteSize));
    controller.close();
  }}), {headers: {'Content-Type': 'text/event-stream; charset=utf-8'}});
}

test('offline: UTF-8/CRLF跨字节分片、心跳、推理事件以及空final不会破坏候选', async () => {
  const text = JSON.stringify(plan());
  const result = await collectResponse(responseOf(': heartbeat\r\n\r\n' +
    event('chat.reasoning', {content: '这不是输出JSON，不应拼入'}) +
    event('chat.delta', {content: text.slice(0, 19)}) + event('chat.delta', {content: text.slice(19)}) +
    event('chat.usage_summary', {usage: {input_tokens: 120, output_tokens: 80, total_tokens: 200, raw_secret: 'not-retained'}}) +
    event('chat.final', {content: '', request_id: 'req-offline'}), 1));
  assert.equal(result.text, text);
  assert.deepEqual(result.usage, {input_tokens: 120, output_tokens: 80, total_tokens: 200});
  assert.equal(result.request_id, 'req-offline');
  assert.equal(validateCandidate(result.text, input).candidate.tasks.length, 6);
});
test('offline: 非空final替换delta而不是重复拼接', async () => {
  const text = JSON.stringify(plan());
  const result = await collectResponse(responseOf(event('chat.delta', {content: text}) + event('chat.final', {content: text})));
  assert.equal(result.text, text);
});
test('offline: 只有部分delta或未完成的final帧均不能算成功', async () => {
  await assert.rejects(collectResponse(responseOf(event('chat.delta', {content: '{"outcome":'}))), /未收到chat.final/);
  await assert.rejects(collectResponse(responseOf('event: chat.final\ndata: {"content":"{}"}\n')), /未收到chat.final/);
});
test('offline: HTTP错误、chat.error、工具和交互事件不返回可接受的计划', async () => {
  await assert.rejects(collectResponse(new Response('secret', {status: 401})), /HTTP错误：401/);
  await assert.rejects(collectResponse(new Response('{}', {headers: {'Content-Type': 'application/json'}})), /未返回SSE/);
  for (const name of ['chat.error', 'chat.ask_user_question', 'chat.invocation_paused', 'chat.interrupt_result', 'chat.tool_call']) {
    await assert.rejects(collectResponse(responseOf(event(name, {error: 'must-not-be-displayed'}))));
  }
});
test('offline: JSON围栏可兼容但必须报告，非约定字段及错误分支被拒绝', () => {
  assert.equal(validateCandidate('```json\n' + JSON.stringify(plan()) + '\n```', input).warnings.length, 1);
  assert.throws(() => validateCandidate(JSON.stringify({...plan(), sql: 'fake'}), input), /未约定字段/);
  assert.throws(() => validateCandidate(JSON.stringify({...plan(), outcome: 'infeasible'}), input), /分支/);
  assert.throws(() => validateCandidate(JSON.stringify({...plan(), outcome: 'needs_clarification', tasks: []}), input), /分支/);
});
test('offline: 不能因总量足够而忽略单日超量或已有占用', () => {
  const result = plan();
  result.tasks[1].scheduled_date = '2026-11-16';
  assert.throws(() => validateCandidate(JSON.stringify(result), input), /逐日容量超限/);
  const occupied = structuredClone(input);
  occupied.context.availability[0].existing_occupancy_minutes = 15;
  assert.throws(() => validateCandidate(JSON.stringify(plan()), occupied), /逐日容量超限/);
});
test('offline regression: 拒绝真实调用中出现的容量不足后仍追问延期/删减的结构', () => {
  const result = {outcome: 'infeasible', summary: '必需300分钟，可用210分钟，缺90分钟。',
    reasons: ['硬截止内无法排入全部必需任务。'],
    questions: ['若每日30分钟不可调整，是否允许将截止日期延后，或减少/替换部分单元的必需工作量？'], tasks: []};
  const insufficient = getCase('infeasible').input;
  assert.throws(() => validateCandidate(JSON.stringify(result), insufficient), /容量不足分支验收失败/);
  result.questions = [];
  assert.equal(validateCandidate(JSON.stringify(result), insufficient).candidate.outcome, 'infeasible');
});
test('offline: 无预算日期、硬截止后、无效日期和非整数分钟被拒绝', () => {
  for (const [key, value] of [['scheduled_date', '2026-11-23'], ['scheduled_date', '2026-02-30'], ['estimated_minutes', 30.5]]) {
    const result = plan(); result.tasks[0][key] = value;
    assert.throws(() => validateCandidate(JSON.stringify(result), input), /不合法/);
  }
  const missingBudget = structuredClone(input); missingBudget.context.availability.shift();
  assert.throws(() => validateCandidate(JSON.stringify(plan()), missingBudget), /不合法/);
});
test('offline: InvokeChat准确使用query封装、独立session与入站Bearer，不伪造版本参数', async () => {
  const marker = 'offline-key';
  let captured;
  const run = () => invokePlanner({endpoint: 'https://defaultgw-example.cn-southwest-2.huaweicloud-agentarts.com',
    agentName: 'initial-planner-v1', apiKey: marker, input, fetchImpl: async (url, options) => {
      captured = {url, options};
      return responseOf(event('chat.final', {content: JSON.stringify(plan())}));
    }});
  const first = await run();
  const firstSession = first.session_id;
  const second = await run();
  assert.notEqual(firstSession, second.session_id);
  assert.equal(captured.url, 'https://defaultgw-example.cn-southwest-2.huaweicloud-agentarts.com/runtimes/managed-initial-planner-v1/invocations/v1/chat/completions');
  assert.equal(captured.options.headers.Authorization, `Bearer ${marker}`);
  assert.deepEqual(JSON.parse(JSON.parse(captured.options.body).query), input);
  assert.deepEqual(Object.keys(JSON.parse(captured.options.body)), ['query']);
  assert.equal(JSON.stringify(second).includes(marker), false);
});
test('offline: 拒绝非官方域名、重定向、错误凭据格式；网络异常不泄露密钥', async () => {
  const params = {endpoint: 'https://evil.example', agentName: 'initial-planner-v1', apiKey: 'offline-secret', input};
  assert.throws(() => makeRequest(params), /华为云HTTPS/);
  assert.throws(() => makeRequest({...params, endpoint: 'https://example.myhuaweicloud.com', apiKey: 'Bearer secret'}), /原值/);
  const error = await invokePlanner({...params, endpoint: 'https://example.myhuaweicloud.com', fetchImpl: async (_url, options) => {
    assert.equal(options.redirect, 'error');
    throw new Error(`network log ${params.apiKey}`);
  }}).catch(value => value);
  assert.equal(error.message.includes(params.apiKey), false);
});
