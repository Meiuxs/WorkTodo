import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createCliContext } from '../../cli/context.js';
import { createMcpServer } from '../../mcp/protocol.js';
import { createTools } from '../../mcp/tools.js';
import {
  addLocalDays,
  endOfMonth,
  endOfWeek,
  startOfMonth,
  startOfWeek,
  toLocalDate,
} from '../../src/domain/dates.js';

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'query-tools-test', version: '1' } },
};

const TOOL_NAMES = [
  'list_today',
  'list_inbox',
  'list_week',
  'list_completed',
  'search_tasks',
  'get_task',
  'list_subtasks',
  'list_categories',
  'list_tags',
  'get_summary',
];

async function createContext(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-mcp-query-'));
  const context = await createCliContext({ dataDir });
  t.after(async () => {
    context.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return context;
}

function toolByName(services, name) {
  const tool = createTools({ services }).find((candidate) => candidate.name === name);
  assert.ok(tool, `缺少工具 ${name}`);
  return tool;
}

function createHarness(services) {
  const messages = [];
  const server = createMcpServer({
    tools: createTools({ services }),
    version: 'test',
    output: { write: (line) => messages.push(JSON.parse(line)) },
    log: () => {},
  });
  return { server, messages };
}

async function callTool(harness, name, args) {
  harness.messages.length = 0;
  await harness.server.handleMessage({
    jsonrpc: '2.0',
    id: 2,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  assert.equal(harness.messages.length, 1);
  return harness.messages[0].result;
}

function idsOf(tasks) {
  return tasks.map((task) => task.id).sort();
}

async function createTask(context, input) {
  const { task } = await context.taskService.create(input);
  return task;
}

test('list_today 只返回今天与逾期任务，并给出本地今天日期', async (t) => {
  const context = await createContext(t);
  const today = toLocalDate(new Date());
  const todayTask = await createTask(context, { title: '今天任务', scheduledDate: today });
  const overdueTask = await createTask(context, { title: '逾期任务', scheduledDate: addLocalDays(today, -1) });
  await createTask(context, { title: '明天任务', scheduledDate: addLocalDays(today, 1) });
  await createTask(context, { title: '收集箱任务' });

  const result = await toolByName(context, 'list_today').handler({});

  assert.equal(result.structuredContent.date, today);
  assert.deepEqual(idsOf(result.structuredContent.tasks), idsOf([todayTask, overdueTask]));
  assert.equal(result.text, `今天（${today}）有 2 个任务`);
});

test('list_inbox 只返回没有计划日期的收集箱任务', async (t) => {
  const context = await createContext(t);
  const today = toLocalDate(new Date());
  const inboxTask = await createTask(context, { title: '收集箱任务' });
  await createTask(context, { title: '今天任务', scheduledDate: today });

  const result = await toolByName(context, 'list_inbox').handler();

  assert.deepEqual(idsOf(result.structuredContent.tasks), [inboxTask.id]);
  assert.equal(result.text, '收集箱有 1 个任务');
});

test('search_tasks 命中标题并排除回收站任务', async (t) => {
  const context = await createContext(t);
  const hit = await createTask(context, { title: '写周报' });
  await createTask(context, { title: '整理资料' });
  const trashed = await createTask(context, { title: '写周报旧版' });
  await context.taskService.trash(trashed.id, trashed.revision);

  const result = await toolByName(context, 'search_tasks').handler({ query: '周报' });

  assert.deepEqual(idsOf(result.structuredContent.tasks), [hit.id]);
  assert.equal(result.text, '搜索“周报”找到 1 个任务');
});

test('get_task 不存在时通过协议返回 isError', async (t) => {
  const context = await createContext(t);
  const existing = await createTask(context, { title: '可读取任务' });
  const harness = createHarness(context);
  await harness.server.handleMessage(INITIALIZE);

  const missing = await callTool(harness, 'get_task', { id: 'missing-task' });
  assert.equal(missing.isError, true);
  assert.match(missing.content[0].text, /missing-task/);

  const found = await callTool(harness, 'get_task', { id: existing.id });
  assert.equal(found.isError, undefined);
  assert.equal(found.structuredContent.task.id, existing.id);
});

test('list_subtasks 只返回指定父任务的子任务', async (t) => {
  const context = await createContext(t);
  const parentA = await createTask(context, { title: '父任务 A' });
  const parentB = await createTask(context, { title: '父任务 B' });
  const childA1 = await createTask(context, { title: '子任务 A1', parentId: parentA.id });
  const childA2 = await createTask(context, { title: '子任务 A2', parentId: parentA.id });
  await createTask(context, { title: '子任务 B1', parentId: parentB.id });

  const result = await toolByName(context, 'list_subtasks').handler({ parentId: parentA.id });

  assert.equal(result.structuredContent.parentId, parentA.id);
  assert.deepEqual(idsOf(result.structuredContent.tasks), idsOf([childA1, childA2]));
  assert.equal(result.text, '父任务有 2 个子任务');
});

test('get_summary 的 week 与 month 分别返回范围文本与统计', async (t) => {
  const context = await createContext(t);
  const today = toLocalDate(new Date());
  const created = await createTask(context, { title: '已完成任务', scheduledDate: today });
  await context.taskService.complete(created.id, created.revision);

  const week = await toolByName(context, 'get_summary').handler({ period: 'week' });
  assert.equal(week.structuredContent.kind, 'week');
  assert.equal(week.structuredContent.title, '本周总结');
  assert.equal(week.structuredContent.rangeText, `${startOfWeek(today)} 至 ${endOfWeek(today)}`);
  assert.equal(week.structuredContent.stats.completedCount, 1);
  assert.ok(Object.hasOwn(week.structuredContent.stats, 'completionRate'));
  assert.equal(week.text, week.structuredContent.text);

  const month = await toolByName(context, 'get_summary').handler({ period: 'month' });
  assert.equal(month.structuredContent.kind, 'month');
  assert.equal(month.structuredContent.title, '本月总结');
  assert.equal(month.structuredContent.rangeText, `${startOfMonth(today)} 至 ${endOfMonth(today)}`);
  assert.equal(month.structuredContent.stats.completedCount, 1);
  assert.equal(typeof month.structuredContent.stats.plannedCount, 'number');
  assert.ok(Object.hasOwn(month.structuredContent.stats, 'completionRate'));
  assert.equal(month.text, month.structuredContent.text);
});

test('list_week、list_completed、list_categories、list_tags 返回约定的结构化结果', async (t) => {
  const context = await createContext(t);
  const today = toLocalDate(new Date());
  const scheduled = await createTask(context, { title: '本周任务', scheduledDate: today });
  const completed = await createTask(context, { title: '已完成任务', scheduledDate: today });
  await context.taskService.complete(completed.id, completed.revision);
  const category = await context.taskService.createCategory('工作');
  const tag = await context.tagService.create('重要');

  const week = await toolByName(context, 'list_week').handler({ date: today });
  assert.equal(week.structuredContent.startDate <= today, true);
  assert.equal(week.structuredContent.endDate >= today, true);
  assert.equal(Object.hasOwn(week.structuredContent, 'days'), false);
  assert.equal(Object.hasOwn(week.structuredContent, 'byDate'), false);
  assert.deepEqual(idsOf(week.structuredContent.tasks), idsOf([scheduled, completed]));

  const completedResult = await toolByName(context, 'list_completed').handler({ from: today, to: today });
  assert.equal(completedResult.structuredContent.from, today);
  assert.equal(completedResult.structuredContent.to, today);
  assert.deepEqual(idsOf(completedResult.structuredContent.tasks), [completed.id]);

  const categories = await toolByName(context, 'list_categories').handler();
  assert.deepEqual(categories.structuredContent.categories.map((item) => item.id), [category.id]);
  assert.equal(categories.text, '共有 1 个分类');

  const tags = await toolByName(context, 'list_tags').handler();
  assert.deepEqual(tags.structuredContent.tags.map((item) => item.id), [tag.id]);
  assert.equal(tags.text, '共有 1 个标签');
});

test('search_tasks 拒绝空关键词且不返回任务列表', async (t) => {
  const context = await createContext(t);
  await createTask(context, { title: '不应被返回的任务' });
  const harness = createHarness(context);
  await harness.server.handleMessage(INITIALIZE);

  for (const args of [{}, { query: '   ' }, { query: null }]) {
    const result = await callTool(harness, 'search_tasks', args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /非空关键词/);
    assert.equal(Object.hasOwn(result, 'structuredContent'), false);
  }
});

test('必填参数缺失或类型错误时返回中文 isError', async (t) => {
  const context = await createContext(t);
  const harness = createHarness(context);
  await harness.server.handleMessage(INITIALIZE);

  const cases = [
    ['get_task', {}, /任务 ID/],
    ['get_task', { id: '   ' }, /任务 ID/],
    ['list_subtasks', {}, /父任务 ID/],
    ['list_subtasks', { parentId: 42 }, /父任务 ID/],
  ];
  for (const [name, args, expected] of cases) {
    const result = await callTool(harness, name, args);
    assert.equal(result.isError, true, `${name} 应返回 isError`);
    assert.match(result.content[0].text, expected);
    assert.equal(Object.hasOwn(result, 'structuredContent'), false);
  }
});

test('日期与 period 非法时返回中文 isError', async (t) => {
  const context = await createContext(t);
  const harness = createHarness(context);
  await harness.server.handleMessage(INITIALIZE);

  const cases = [
    ['list_today', { date: '2026-13-01' }, /查询日期 不是有效日期/],
    ['list_week', { date: null }, /周查询日期 必须是 YYYY-MM-DD/],
    ['list_completed', { from: '2026-02-30' }, /完成日期下限 不是有效日期/],
    ['list_completed', { to: 20261204 }, /完成日期上限 必须是 YYYY-MM-DD/],
    ['get_summary', { period: null }, /period 必须是 week 或 month/],
    ['get_summary', { period: 'year' }, /period 必须是 week 或 month/],
  ];
  for (const [name, args, expected] of cases) {
    const result = await callTool(harness, name, args);
    assert.equal(result.isError, true, `${name} 应返回 isError`);
    assert.match(result.content[0].text, expected);
  }
});

test('list_completed 缺省为本月首日至今天', async (t) => {
  const context = await createContext(t);
  const today = toLocalDate(new Date());
  const created = await createTask(context, { title: '本月完成', scheduledDate: today });
  await context.taskService.complete(created.id, created.revision);

  const result = await toolByName(context, 'list_completed').handler({});

  assert.equal(result.structuredContent.from, startOfMonth(today));
  assert.equal(result.structuredContent.to, today);
  assert.deepEqual(idsOf(result.structuredContent.tasks), [created.id]);
  assert.equal(result.text, '本月完成 1 个任务');
});

test('显式传入非今天日期时使用该日、该周与该区间文案', async (t) => {
  const context = await createContext(t);
  const date = '2025-01-02';

  const day = await toolByName(context, 'list_today').handler({ date });
  assert.equal(day.text, `该日（${date}）没有任务`);

  const week = await toolByName(context, 'list_week').handler({ date });
  assert.equal(week.text, `该周（${startOfWeek(date)} 至 ${endOfWeek(date)}）没有任务`);

  const completed = await toolByName(context, 'list_completed').handler({ from: '2025-01-01', to: '2025-01-31' });
  assert.equal(completed.text, '该区间（2025-01-01 至 2025-01-31）没有已完成任务');
});

test('tools/list 包含全部定义完整的查询工具', async () => {
  const harness = createHarness({});
  await harness.server.handleMessage(INITIALIZE);
  harness.messages.length = 0;
  await harness.server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

  assert.equal(harness.messages.length, 1);
  const tools = harness.messages[0].result.tools;
  const names = tools.map((tool) => tool.name);
  for (const name of TOOL_NAMES) assert.ok(names.includes(name), `缺少查询工具 ${name}`);
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 0);
    assert.equal(typeof tool.inputSchema, 'object');
    assert.ok(tool.inputSchema !== null && !Array.isArray(tool.inputSchema));
    assert.equal(tool.inputSchema.type, 'object');
  }
});
