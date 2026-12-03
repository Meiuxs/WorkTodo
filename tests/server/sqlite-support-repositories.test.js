import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { SqliteTaskRepository } from '../../server/storage/sqlite/task-repository.js';
import { SqliteTagRepository } from '../../server/storage/sqlite/tag-repository.js';
import { SqliteTemplateRepository } from '../../server/storage/sqlite/template-repository.js';
import { SqliteSettingsRepository } from '../../server/storage/sqlite/settings-repository.js';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';
const LATER = '2026-12-04T09:00:00.000Z';

// 每个用例独立临时目录，避免 SQLite 文件和迁移锁互相影响。
async function withConnection(body) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-support-'));
  const connection = await openDatabase({ dataDir });
  try {
    await body({ connection });
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

function event(id, taskId, type = 'CREATE', occurredAt = NOW) {
  return { id, taskId, type, occurredAt, detail: null };
}

function makeTask(id, input = {}) {
  return createTask({ title: id, ...input }, NOW, id);
}

function makeTemplate(id, overrides = {}) {
  return {
    id,
    active: true,
    title: `模板 ${id}`,
    scheduledDate: '2026-12-03',
    recurrence: { frequency: 'daily', interval: 1 },
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

async function seedTask(taskRepository, task, eventId = `e-${task.id}`) {
  return taskRepository.create(task, event(eventId, task.id));
}

// ---------- 标签 ----------

test('SQLite 标签创建会去除名称空白并拒绝重复名称与重复 id', () => withConnection(async ({ connection }) => {
  const tags = new SqliteTagRepository({ connection });

  const created = await tags.create({ id: 't1', name: '  客户  ', createdAt: NOW, updatedAt: NOW });
  assert.equal(created.name, '客户');
  assert.equal((await tags.get('t1')).name, '客户');

  await assert.rejects(
    () => tags.create({ id: 't2', name: ' 客户 ', createdAt: NOW, updatedAt: NOW }),
    (error) => error.name === 'ConstraintError',
  );
  assert.equal(await tags.get('t2'), undefined);

  await assert.rejects(
    () => tags.create({ id: 't1', name: '其他', createdAt: NOW, updatedAt: NOW }),
    (error) => error.name === 'ConstraintError',
  );
  assert.equal((await tags.get('t1')).name, '客户');
}));

test('SQLite 标签校验、查询与按 id 排序', () => withConnection(async ({ connection }) => {
  const tags = new SqliteTagRepository({ connection });

  await assert.rejects(() => tags.create(null), (error) => error.name === 'ValidationError');
  await assert.rejects(() => tags.create({ name: '客户' }), (error) => error.name === 'ValidationError');
  await assert.rejects(() => tags.create({ id: '', name: '客户' }), (error) => error.name === 'ValidationError');
  await assert.rejects(() => tags.create({ id: 't1', name: '   ' }), (error) => error.name === 'ValidationError');

  await tags.create({ id: 't2', name: '内部', createdAt: NOW, updatedAt: NOW });
  await tags.create({ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW });
  assert.deepEqual((await tags.list()).map((tag) => tag.id), ['t1', 't2']);
  assert.equal(await tags.get('missing'), undefined);
}));

test('SQLite 标签更新校验存在性、唯一名并去除空白', () => withConnection(async ({ connection }) => {
  const tags = new SqliteTagRepository({ connection });
  await tags.create({ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW });
  await tags.create({ id: 't2', name: '供应商', createdAt: NOW, updatedAt: NOW });

  await assert.rejects(
    () => tags.update({ id: 'missing', name: '新名称', createdAt: NOW, updatedAt: NOW }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => tags.update({ id: 't2', name: ' 客户 ', createdAt: NOW, updatedAt: NOW }),
    (error) => error.name === 'ConstraintError',
  );
  assert.equal((await tags.get('t2')).name, '供应商');

  const updated = await tags.update({ id: 't1', name: '  VIP  ', createdAt: NOW, updatedAt: LATER });
  assert.equal(updated.name, 'VIP');
  assert.equal((await tags.get('t1')).name, 'VIP');
  assert.equal((await tags.get('t1')).updatedAt, LATER);
}));

test('SQLite 删除标签会从多个任务去关联、递增 revision、写事件并重建搜索', () => withConnection(async ({ connection }) => {
  const tags = new SqliteTagRepository({ connection });
  const taskRepository = new SqliteTaskRepository({ connection });
  await tags.create({ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW });
  await tags.create({ id: 't2', name: '内部', createdAt: NOW, updatedAt: NOW });

  const taskA = makeTask('a', { title: '客户报价', tagIds: ['t1', 't2'] });
  const taskB = makeTask('b', { title: '客户回访', tagIds: ['t1'] });
  const taskC = makeTask('c', { title: '内部周报', tagIds: ['t2'] });
  await seedTask(taskRepository, taskA);
  await seedTask(taskRepository, taskB);
  await seedTask(taskRepository, taskC);
  const beforeC = await taskRepository.get('c');

  const createEvent = (task) => event(`detach-${task.id}`, task.id, 'EDIT', LATER);
  await tags.deleteAndDetach('t1', { updatedAt: LATER, createEvent });

  assert.equal(await tags.get('t1'), undefined);
  assert.notEqual(await tags.get('t2'), undefined);

  const detachedA = await taskRepository.get('a');
  const detachedB = await taskRepository.get('b');
  assert.equal(detachedA.revision, 1);
  assert.deepEqual(detachedA.tagIds, ['t2']);
  assert.equal(detachedA.updatedAt, LATER);
  assert.equal(detachedA.title, '客户报价');
  assert.equal(detachedB.revision, 1);
  assert.deepEqual(detachedB.tagIds, []);

  assert.deepEqual(await taskRepository.get('c'), beforeC);

  assert.notEqual(
    connection.db.prepare('SELECT id FROM events WHERE id = ?').get('detach-a'),
    undefined,
  );
  assert.notEqual(
    connection.db.prepare('SELECT id FROM events WHERE id = ?').get('detach-b'),
    undefined,
  );
  assert.equal(
    connection.db.prepare('SELECT id FROM events WHERE id = ?').get('detach-c'),
    undefined,
  );
  for (const taskId of ['a', 'b']) {
    const row = connection.db.prepare('SELECT COUNT(*) AS n FROM search_grams WHERE task_id = ?').get(taskId);
    assert.ok(row.n > 0, `任务 ${taskId} 的搜索索引应已重建`);
  }

  assert.deepEqual(
    (await taskRepository.search('客户')).map((task) => task.id).sort(),
    ['a', 'b'],
  );
}));

test('SQLite 删除标签拒绝未知标签、缺失事件工厂与生成事件失败，并回滚全部写入', () => withConnection(async ({ connection }) => {
  const tags = new SqliteTagRepository({ connection });
  const taskRepository = new SqliteTaskRepository({ connection });
  await tags.create({ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW });

  await assert.rejects(
    () => tags.deleteAndDetach('missing', { updatedAt: LATER, createEvent: () => null }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => tags.deleteAndDetach('t1', { updatedAt: LATER, createEvent: null }),
    (error) => error.name === 'ValidationError',
  );

  const taskD = makeTask('d', { tagIds: ['t1'] });
  const taskE = makeTask('e', { tagIds: ['t1'] });
  await seedTask(taskRepository, taskD);
  await seedTask(taskRepository, taskE);

  // 第二个任务才失败：验证整批校验先完成，且失败时不留下任何部分写入。
  const createEvent = (task) => {
    if (task.id === 'e') throw new Error('事件生成失败');
    return event(`partial-${task.id}`, task.id, 'EDIT', LATER);
  };
  await assert.rejects(
    () => tags.deleteAndDetach('t1', { updatedAt: LATER, createEvent }),
    (error) => error.message === '事件生成失败',
  );

  assert.notEqual(await tags.get('t1'), undefined);
  for (const taskId of ['d', 'e']) {
    const task = await taskRepository.get(taskId);
    assert.equal(task.revision, 0);
    assert.deepEqual(task.tagIds, ['t1']);
    assert.equal(
      connection.db.prepare('SELECT id FROM events WHERE id = ?').get(`partial-${taskId}`),
      undefined,
    );
  }

  // event.taskId 不匹配属于 ValidationError，同样整体回滚。
  await assert.rejects(
    () => tags.deleteAndDetach('t1', {
      updatedAt: LATER,
      createEvent: (task) => event(`bad-${task.id}`, 'another-task', 'EDIT', LATER),
    }),
    (error) => error.name === 'ValidationError',
  );
  assert.notEqual(await tags.get('t1'), undefined);
  assert.deepEqual((await taskRepository.get('d')).tagIds, ['t1']);
}));

// ---------- 重复模板 ----------

test('SQLite 模板创建同时写入模板、任务、事件与搜索索引，并支持查询、导出与更新', () => withConnection(async ({ connection }) => {
  const taskRepository = new SqliteTaskRepository({ connection });
  const templates = new SqliteTemplateRepository({ connection, taskRepository });
  const template = makeTemplate('r1', { title: '周报' });
  const task = createTask({ title: '周报' }, NOW, 'task1');

  const result = await templates.createWithTask(template, task, event('e1', 'task1'));
  assert.equal(result.template.title, '周报');
  assert.equal(result.task.id, 'task1');

  assert.equal((await templates.get('r1')).title, '周报');
  assert.equal((await taskRepository.get('task1')).title, '周报');
  assert.notEqual(connection.db.prepare('SELECT id FROM events WHERE id = ?').get('e1'), undefined);
  assert.ok(
    connection.db.prepare('SELECT COUNT(*) AS n FROM search_grams WHERE task_id = ?').get('task1').n > 0,
  );

  await templates.createWithTask(
    makeTemplate('r2', { title: '日报' }),
    createTask({ title: '日报' }, NOW, 'task2'),
    event('e2', 'task2'),
  );
  assert.deepEqual((await templates.list()).map((item) => item.id), ['r1', 'r2']);
  assert.deepEqual(
    (await templates.exportAll()).templates.map((item) => item.id),
    ['r1', 'r2'],
  );

  await assert.rejects(
    () => templates.update(makeTemplate('missing')),
    (error) => error.name === 'ValidationError',
  );

  const updated = await templates.update({ ...(await templates.get('r1')), title: '月报', active: false });
  assert.equal(updated.title, '月报');
  assert.equal((await templates.get('r1')).title, '月报');
  assert.equal((await templates.get('r1')).active, false);
  assert.equal(
    connection.db.prepare('SELECT active FROM recurring_templates WHERE id = ?').get('r1').active,
    0,
  );
}));

test('SQLite 模板拒绝重复 id 且不创建任务、事件或搜索索引', () => withConnection(async ({ connection }) => {
  const taskRepository = new SqliteTaskRepository({ connection });
  const templates = new SqliteTemplateRepository({ connection, taskRepository });
  await templates.createWithTask(
    makeTemplate('r1'),
    createTask({ title: '任务一' }, NOW, 'task1'),
    event('e1', 'task1'),
  );

  await assert.rejects(
    () => templates.createWithTask(
      makeTemplate('r1', { title: '重复模板' }),
      createTask({ title: '任务二' }, NOW, 'task2'),
      event('e2', 'task2'),
    ),
    (error) => error.name === 'ConstraintError',
  );

  assert.equal(await taskRepository.get('task2'), undefined);
  assert.equal(connection.db.prepare('SELECT id FROM events WHERE id = ?').get('e2'), undefined);
  assert.equal(
    connection.db.prepare('SELECT COUNT(*) AS n FROM search_grams WHERE task_id = ?').get('task2').n,
    0,
  );
  assert.equal((await templates.get('r1')).title, '模板 r1');
}));

test('SQLite 模板校验任务与事件归属', () => withConnection(async ({ connection }) => {
  const taskRepository = new SqliteTaskRepository({ connection });
  const templates = new SqliteTemplateRepository({ connection, taskRepository });

  // 事件归属不一致在 IndexedDB 与 SQLite 端都抛 TypeError。
  await assert.rejects(
    () => templates.createWithTask(
      makeTemplate('r1'),
      createTask({ title: '任务' }, NOW, 'task1'),
      event('e1', 'other-task'),
    ),
    (error) => error instanceof TypeError,
  );
  assert.equal(await templates.get('r1'), undefined);
  assert.equal(await taskRepository.get('task1'), undefined);

  // 任务本身非法时同样拒绝，且不留下模板。
  await assert.rejects(
    () => templates.createWithTask(makeTemplate('r2'), { id: 'task2' }, event('e2', 'task2')),
    (error) => error.name === 'ValidationError',
  );
  assert.equal(await templates.get('r2'), undefined);
}));

// ---------- 设置 ----------

test('SQLite 设置与元数据往返、覆盖，未保存时返回 undefined', () => withConnection(async ({ connection }) => {
  const settings = new SqliteSettingsRepository({ connection });

  assert.equal(await settings.getSettings(), undefined);
  assert.equal(await settings.getMetadata(), undefined);

  assert.deepEqual(await settings.saveSettings({ theme: 'dark' }), { theme: 'dark' });
  assert.deepEqual(await settings.saveSettings({ theme: 'light', weekStart: 1 }), { theme: 'light', weekStart: 1 });
  assert.deepEqual(await settings.getSettings(), { theme: 'light', weekStart: 1 });

  assert.deepEqual(await settings.saveMetadata({ lastBackupAt: NOW }), { lastBackupAt: NOW });
  assert.deepEqual(await settings.getMetadata(), { lastBackupAt: NOW });
}));

test('SQLite 设置拒绝嵌套任务数组且保留旧值', () => withConnection(async ({ connection }) => {
  const settings = new SqliteSettingsRepository({ connection });
  await settings.saveSettings({ theme: 'dark' });

  await assert.rejects(
    () => settings.saveSettings({ theme: 'light', tasks: [{ id: 't1' }] }),
    (error) => error instanceof TypeError,
  );
  await assert.rejects(
    () => settings.saveMetadata({ nested: { tasks: [] } }),
    (error) => error instanceof TypeError,
  );

  assert.deepEqual(await settings.getSettings(), { theme: 'dark' });
  assert.equal(await settings.getMetadata(), undefined);
}));
