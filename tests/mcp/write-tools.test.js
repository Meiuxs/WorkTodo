import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createCliContext } from '../../cli/context.js';
import { createMcpServer } from '../../mcp/protocol.js';
import { createTools } from '../../mcp/tools.js';
import { addLocalDays, toLocalDate } from '../../src/domain/dates.js';

const QUERY_TOOL_NAMES = [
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

const WRITE_TOOL_NAMES = [
  'create_task',
  'update_task',
  'start_task',
  'complete_task',
  'cancel_task',
  'trash_task',
  'restore_task',
  'untrash_task',
  'postpone_task',
  'create_category',
  'create_tag',
];

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'write-tools-test', version: '1' } },
};

async function createContext(t) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-mcp-write-'));
  const context = await createCliContext({ dataDir });
  t.after(async () => {
    context.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return context;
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

async function initializedHarness(t, context) {
  const harness = createHarness(context);
  await harness.server.handleMessage(INITIALIZE);
  return harness;
}

async function createTask(context, input) {
  const { task } = await context.taskService.create(input);
  return task;
}

test('tools/list 暴露 21 个定义完整且名字唯一的工具', async () => {
  const harness = createHarness({});
  await harness.server.handleMessage(INITIALIZE);
  harness.messages.length = 0;
  await harness.server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });

  const tools = harness.messages[0].result.tools;
  assert.equal(tools.length, 21);
  const names = tools.map((tool) => tool.name);
  assert.equal(new Set(names).size, names.length);
  assert.deepEqual(names.slice(0, QUERY_TOOL_NAMES.length), QUERY_TOOL_NAMES);
  assert.deepEqual(names.slice(QUERY_TOOL_NAMES.length), WRITE_TOOL_NAMES);
  for (const tool of tools) {
    assert.equal(typeof tool.description, 'string');
    assert.ok(tool.description.length > 0);
    assert.equal(typeof tool.inputSchema, 'object');
    assert.ok(tool.inputSchema !== null && !Array.isArray(tool.inputSchema));
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
  }

  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  assert.deepEqual(byName.get('create_task').inputSchema.required, ['title']);
  assert.deepEqual(byName.get('update_task').inputSchema.required, ['id', 'expectedRevision']);
  assert.deepEqual(byName.get('postpone_task').inputSchema.required, ['id', 'date']);
  assert.deepEqual(byName.get('create_category').inputSchema.required, ['name']);
  assert.deepEqual(byName.get('create_tag').inputSchema.required, ['name']);

  for (const name of ['start_task', 'complete_task', 'cancel_task', 'trash_task', 'restore_task', 'untrash_task']) {
    const schema = byName.get(name).inputSchema;
    assert.deepEqual(schema.required, ['id'], `${name} 只要求 id`);
    assert.equal(schema.required.includes('force'), false, `${name} 的 force 不应为必填`);
    assert.equal(schema.properties.force.type, 'boolean');
  }

  // date: null（收集箱）与 category: null（清除分类）是合法语义，schema 必须允许 null。
  for (const [name, property] of [
    ['create_task', 'date'],
    ['create_task', 'category'],
    ['update_task', 'date'],
    ['update_task', 'category'],
  ]) {
    assert.deepEqual(byName.get(name).inputSchema.properties[property].type, ['string', 'null'], `${name}.${property}`);
  }
  assert.match(byName.get('create_task').inputSchema.properties.date.description, /null.*inbox|inbox.*null/);
});

test('create_task 的 date 缺省今天，null 与 inbox 进入收集箱', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const today = toLocalDate(new Date());

  const defaulted = await callTool(harness, 'create_task', { title: '今天任务' });
  assert.equal(defaulted.isError, undefined);
  assert.equal(defaulted.structuredContent.task.scheduledDate, today);
  assert.match(defaulted.content[0].text, /已创建任务：今天任务/);

  for (const [index, date] of [null, 'inbox'].entries()) {
    const inbox = await callTool(harness, 'create_task', { title: `收集箱任务 ${index}`, date });
    assert.equal(inbox.isError, undefined);
    assert.equal(inbox.structuredContent.task.scheduledDate, null);
  }
});

test('create_task 按名称解析 category 与 tags，未命中时报错且不自动创建', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const category = await context.taskService.createCategory('工作');
  const tag = await context.tagService.create('重要');

  const created = await callTool(harness, 'create_task', {
    title: '带分类任务',
    category: '工作',
    tags: ['重要'],
  });
  assert.equal(created.isError, undefined);
  assert.equal(created.structuredContent.task.categoryId, category.id);
  assert.deepEqual(created.structuredContent.task.tagIds, [tag.id]);

  const byId = await callTool(harness, 'create_task', {
    title: '按 ID 匹配',
    category: category.id,
    tags: [tag.id],
  });
  assert.equal(byId.structuredContent.task.categoryId, category.id);
  assert.deepEqual(byId.structuredContent.task.tagIds, [tag.id]);

  const missingCategory = await callTool(harness, 'create_task', { title: '错误分类', category: '不存在' });
  assert.equal(missingCategory.isError, true);
  assert.match(missingCategory.content[0].text, /找不到分类 不存在/);

  const missingTag = await callTool(harness, 'create_task', { title: '错误标签', tags: ['不存在'] });
  assert.equal(missingTag.isError, true);
  assert.match(missingTag.content[0].text, /找不到标签 不存在/);

  assert.equal((await context.taskService.listCategories()).length, 1);
  assert.equal((await context.tagService.list()).length, 1);
});

test('update_task 缺少或非法 expectedRevision 时返回 isError', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const task = await createTask(context, { title: '待更新' });

  for (const args of [{ id: task.id }, { id: task.id, expectedRevision: '0' }, { id: task.id, expectedRevision: -1 }, { id: task.id, expectedRevision: 1.5 }]) {
    const result = await callTool(harness, 'update_task', args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /expectedRevision 必须是非负整数/);
    assert.equal(Object.hasOwn(result, 'structuredContent'), false);
  }
});

test('update_task 使用旧 revision 时返回冲突与最新 revision', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const task = await createTask(context, { title: '并发任务' });
  await context.taskService.edit(task.id, { title: '外部编辑后的标题' }, task.revision);

  const result = await callTool(harness, 'update_task', {
    id: task.id,
    expectedRevision: task.revision,
    title: '覆盖标题',
  });

  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /任务已被其他编辑更新/);
  assert.equal(result.structuredContent.revision, task.revision + 1);
  assert.equal(result.structuredContent.task.id, task.id);
  assert.equal(result.structuredContent.task.title, '外部编辑后的标题');
  assert.equal((await context.taskService.getTask(task.id)).title, '外部编辑后的标题');
});

test('update_task 修改 date、category 与 tags 后读回生效', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const category = await context.taskService.createCategory('工作');
  const tag = await context.tagService.create('重要');
  const task = await createTask(context, { title: '待编辑', scheduledDate: toLocalDate(new Date()) });
  const tomorrow = addLocalDays(toLocalDate(new Date()), 1);

  const updated = await callTool(harness, 'update_task', {
    id: task.id,
    expectedRevision: task.revision,
    date: 'tomorrow',
    category: '工作',
    tags: ['重要'],
    title: '编辑后的标题',
  });
  assert.equal(updated.isError, undefined);
  assert.equal(updated.structuredContent.task.title, '编辑后的标题');

  const readBack = await context.taskService.getTask(task.id);
  assert.equal(readBack.scheduledDate, tomorrow);
  assert.equal(readBack.categoryId, category.id);
  assert.deepEqual(readBack.tagIds, [tag.id]);

  const cleared = await callTool(harness, 'update_task', {
    id: task.id,
    expectedRevision: readBack.revision,
    tags: [],
    category: null,
  });
  assert.equal(cleared.isError, undefined);
  const afterClear = await context.taskService.getTask(task.id);
  assert.deepEqual(afterClear.tagIds, []);
  assert.equal(afterClear.categoryId, null);
});

test('update_task 未命中分类或标签时返回中文错误', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const task = await createTask(context, { title: '待编辑' });

  const category = await callTool(harness, 'update_task', {
    id: task.id,
    expectedRevision: task.revision,
    category: '未知分类',
  });
  assert.equal(category.isError, true);
  assert.match(category.content[0].text, /找不到分类 未知分类/);

  const tags = await callTool(harness, 'update_task', {
    id: task.id,
    expectedRevision: task.revision,
    tags: ['未知标签'],
  });
  assert.equal(tags.isError, true);
  assert.match(tags.content[0].text, /找不到标签 未知标签/);
});

test('complete_task 不传 revision 也能完成，重复任务会返回 nextTask', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const plain = await createTask(context, { title: '普通任务', scheduledDate: toLocalDate(new Date()) });

  const completed = await callTool(harness, 'complete_task', { id: plain.id });
  assert.equal(completed.isError, undefined);
  assert.equal(completed.structuredContent.task.lifecycle, 'completed');
  assert.equal(Object.hasOwn(completed.structuredContent, 'nextTask'), false);
  assert.equal(completed.structuredContent.nextTaskCreated, false);
  assert.equal((await context.taskService.getTask(plain.id)).lifecycle, 'completed');

  const { task: recurring } = await context.recurringService.createTemplate({
    title: '每日站会',
    scheduledDate: '2026-12-03',
    recurrence: { frequency: 'daily', interval: 1 },
  });
  const next = await callTool(harness, 'complete_task', { id: recurring.id });
  assert.equal(next.isError, undefined);
  assert.equal(next.structuredContent.nextTask.scheduledDate, '2026-12-04');
  assert.equal(next.structuredContent.nextTaskCreated, true);
  assert.match(next.content[0].text, /下一次安排在 2026-12-04/);
});

test('complete_task 对含未完成子任务的父任务默认拒绝并提示 force', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const parent = await createTask(context, { title: '上线', scheduledDate: toLocalDate(new Date()) });
  await createTask(context, { title: '回归', parentId: parent.id });

  const refused = await callTool(harness, 'complete_task', { id: parent.id });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /父任务仍有未完成子任务/);
  assert.match(refused.content[0].text, /force: true/);
  assert.equal((await context.taskService.getTask(parent.id)).lifecycle, 'todo');

  const forced = await callTool(harness, 'complete_task', { id: parent.id, force: true });
  assert.equal(forced.isError, undefined);
  assert.equal(forced.structuredContent.task.lifecycle, 'completed');
  assert.equal(forced.structuredContent.completedChildren.length, 1);
});

test('restore_task 对含已完成子任务的父任务默认拒绝，带 force 时级联恢复', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const parent = await createTask(context, { title: '上线', scheduledDate: toLocalDate(new Date()) });
  const child = await createTask(context, { title: '回归', parentId: parent.id });

  const completed = await callTool(harness, 'complete_task', { id: parent.id, force: true });
  assert.equal(completed.isError, undefined);
  assert.equal(completed.structuredContent.task.lifecycle, 'completed');
  assert.equal(completed.structuredContent.completedChildren.length, 1);

  const refused = await callTool(harness, 'restore_task', { id: parent.id });
  assert.equal(refused.isError, true);
  assert.match(refused.content[0].text, /父任务有已完成子任务/);
  assert.match(refused.content[0].text, /force: true/);

  const restored = await callTool(harness, 'restore_task', { id: parent.id, force: true });
  assert.equal(restored.isError, undefined);
  assert.equal(restored.structuredContent.task.lifecycle, 'todo');
  assert.equal(restored.structuredContent.restoredChildren.length, 1);
  assert.equal(restored.structuredContent.restoredChildren[0].id, child.id);
  assert.equal((await context.taskService.getTask(child.id)).lifecycle, 'todo');
});

test('start/cancel/trash/untrash/postpone 按 revision 推进状态', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const today = toLocalDate(new Date());
  const task = await createTask(context, { title: '状态任务', scheduledDate: today });

  const started = await callTool(harness, 'start_task', { id: task.id });
  assert.equal(started.isError, undefined);
  assert.equal(started.structuredContent.task.lifecycle, 'in_progress');

  const cancelled = await callTool(harness, 'cancel_task', { id: task.id });
  assert.equal(cancelled.isError, undefined);
  assert.equal(cancelled.structuredContent.task.lifecycle, 'cancelled');

  const trashable = await createTask(context, { title: '回收站任务', scheduledDate: today });
  const trashed = await callTool(harness, 'trash_task', { id: trashable.id });
  assert.equal(trashed.isError, undefined);
  assert.notEqual(trashed.structuredContent.task.trashedAt, null);

  const untrashed = await callTool(harness, 'untrash_task', { id: trashable.id });
  assert.equal(untrashed.isError, undefined);
  assert.equal(untrashed.structuredContent.task.trashedAt, null);

  const postponed = await callTool(harness, 'postpone_task', { id: trashable.id, date: 'tomorrow' });
  assert.equal(postponed.isError, undefined);
  assert.equal(postponed.structuredContent.task.scheduledDate, addLocalDays(today, 1));
});

test('postpone_task 要求合法日期且拒绝收集箱', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const task = await createTask(context, { title: '待推迟', scheduledDate: toLocalDate(new Date()) });

  for (const args of [{ id: task.id }, { id: task.id, date: null }, { id: task.id, date: 'inbox' }]) {
    const result = await callTool(harness, 'postpone_task', args);
    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /需要日期|不能是收集箱/);
  }
  const invalid = await callTool(harness, 'postpone_task', { id: task.id, date: '2026-13-01' });
  assert.equal(invalid.isError, true);
  assert.match(invalid.content[0].text, /不是有效日期/);
});

test('create_category 允许重名，create_tag 重名时透出既有错误文本', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);

  const category = await callTool(harness, 'create_category', { name: '工作' });
  assert.equal(category.isError, undefined);
  assert.equal(category.structuredContent.category.name, '工作');

  // 分类仓储只约束 id（categories 表没有 name 唯一约束），与任务服务语义一致。
  const duplicateCategory = await callTool(harness, 'create_category', { name: '工作' });
  assert.equal(duplicateCategory.isError, undefined);
  assert.notEqual(duplicateCategory.structuredContent.category.id, category.structuredContent.category.id);

  const emptyCategory = await callTool(harness, 'create_category', { name: '   ' });
  assert.equal(emptyCategory.isError, true);
  assert.match(emptyCategory.content[0].text, /分类名称/);

  const tag = await callTool(harness, 'create_tag', { name: '重要' });
  assert.equal(tag.isError, undefined);
  assert.equal(tag.structuredContent.tag.name, '重要');

  const duplicateTag = await callTool(harness, 'create_tag', { name: '重要' });
  assert.equal(duplicateTag.isError, true);
  assert.match(duplicateTag.content[0].text, /已存在/);
});

test('状态工具接受旧 revision 时返回冲突与最新任务', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);
  const task = await createTask(context, { title: '状态冲突' });
  await context.taskService.edit(task.id, { title: '外部编辑' }, task.revision);

  const result = await callTool(harness, 'start_task', { id: task.id, expectedRevision: task.revision });
  assert.equal(result.isError, true);
  assert.match(result.content[0].text, /任务已被其他编辑更新/);
  assert.equal(result.structuredContent.revision, task.revision + 1);
  assert.equal(result.structuredContent.task.title, '外部编辑');
});

test('任务 ID 缺失时返回中文 isError', async (t) => {
  const context = await createContext(t);
  const harness = await initializedHarness(t, context);

  for (const name of ['start_task', 'complete_task', 'cancel_task', 'trash_task', 'restore_task', 'untrash_task', 'postpone_task', 'update_task']) {
    const result = await callTool(harness, name, { expectedRevision: 0, date: 'tomorrow' });
    assert.equal(result.isError, true, `${name} 应返回 isError`);
    assert.match(result.content[0].text, /需要任务 ID/);
  }
});
