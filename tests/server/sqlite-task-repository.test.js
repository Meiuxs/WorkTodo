import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { SqliteTaskRepository } from '../../server/storage/sqlite/task-repository.js';
import { createTask } from '../../src/domain/task.js';
import { createSearchIndexRecord } from '../../src/data/search-index.js';

const NOW = '2026-12-03T08:00:00.000Z';
const DAY1 = '2026-12-01T00:00:00.000Z';
const DAY2 = '2026-12-02T00:00:00.000Z';
const DAY3 = '2026-12-03T00:00:00.000Z';
const EVENT = (id, taskId, type = 'CREATE', occurredAt = NOW) => ({ id, taskId, type, occurredAt, detail: null });

// 每个用例独立临时目录，避免 SQLite 文件和迁移锁互相影响。
async function withRepository(body) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    await body({ repo: new SqliteTaskRepository({ connection }), connection, dataDir });
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

function makeTask(id, input = {}, now = NOW) {
  return createTask({ title: id, ...input }, now, id);
}

function completedTask(id, completedAt, input = {}) {
  return {
    ...createTask({ title: id, ...input }, NOW, id),
    lifecycle: 'completed',
    completedAt,
  };
}

async function seed(repo, tasks) {
  for (const [task, eventId = `e-${task.id}`] of tasks) {
    await repo.create(task, EVENT(eventId, task.id));
  }
}

test('SQLite 任务创建、查询、搜索与 revision 冲突', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    const repo = new SqliteTaskRepository({ connection });
    const task = createTask({ title: '客户报价' }, NOW, 't1');
    await repo.create(task, EVENT('e1', 't1'));
    assert.equal((await repo.get('t1')).title, '客户报价');
    assert.deepEqual((await repo.search('报价')).map((item) => item.id), ['t1']);
    await assert.rejects(
      () => repo.update({ ...task, title: '改名' }, 99, EVENT('e2', 't1', 'EDIT')),
      (error) => error.name === 'ConflictError',
    );
    assert.equal((await repo.get('t1')).title, '客户报价');
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('SQLite 更新递增 revision，冲突不改变已保存的行', () => withRepository(async ({ repo }) => {
  const created = makeTask('t1', { title: '原始标题' });
  await seed(repo, [[created]]);

  const updated = await repo.update({ ...created, title: '新标题' }, 0, EVENT('e-update', 't1', 'EDIT'));
  assert.equal(updated.revision, 1);
  assert.equal(updated.title, '新标题');
  assert.equal((await repo.get('t1')).revision, 1);
  assert.equal((await repo.get('t1')).title, '新标题');

  await assert.rejects(
    () => repo.update({ ...created, title: '过期覆盖' }, 0, EVENT('e-stale', 't1', 'EDIT')),
    (error) => error.name === 'ConflictError' && error.taskId === 't1',
  );
  const afterConflict = await repo.get('t1');
  assert.equal(afterConflict.title, '新标题');
  assert.equal(afterConflict.revision, 1);

  await assert.rejects(
    () => repo.update({ ...created, id: 'missing' }, 0, EVENT('e-missing', 'missing', 'EDIT')),
    (error) => error.name === 'ConflictError' && error.taskId === 'missing',
  );
  await assert.rejects(
    () => repo.update(created, -1, EVENT('e-invalid', 't1', 'EDIT')),
    (error) => error.name === 'ValidationError',
  );
}));

test('SQLite 创建与更新校验事件归属和字段，失败时不写入任何行', () => withRepository(async ({ repo, connection }) => {
  const task = makeTask('t1');

  // event.taskId 与任务不一致：事务开始前就拒绝，任务、事件、搜索索引都不写入。
  await assert.rejects(
    () => repo.create(task, EVENT('bad-event', 'other')),
    (error) => error.name === 'ValidationError' && error.message === 'event.taskId 必须与任务一致',
  );
  assert.equal(connection.inTransaction, 0);
  for (const table of ['tasks', 'events', 'search_grams']) {
    assert.equal(connection.db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get().count, 0);
  }

  // 事件字段不完整（缺少 occurredAt）同样在事务前抛 ValidationError。
  await assert.rejects(
    () => repo.create(task, { id: 'e-no-time', taskId: 't1', type: 'CREATE', detail: null }),
    (error) => error.name === 'ValidationError' && /occurredAt/.test(error.message),
  );
  assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count, 0);

  await seed(repo, [[task]]);
  const eventsBefore = connection.db.prepare('SELECT COUNT(*) AS count FROM events').get().count;

  await assert.rejects(
    () => repo.update({ ...task, title: '改名' }, 0, EVENT('bad-update', 'other', 'EDIT')),
    (error) => error.name === 'ValidationError' && error.message === 'event.taskId 必须与任务一致',
  );
  await assert.rejects(
    () => repo.update({ ...task, title: '改名' }, 0, { id: 'e-no-time-update', taskId: 't1', type: 'EDIT' }),
    (error) => error.name === 'ValidationError' && /occurredAt/.test(error.message),
  );
  const persisted = await repo.get('t1');
  assert.equal(persisted.title, 't1');
  assert.equal(persisted.revision, 0);
  assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM events').get().count, eventsBefore);

  // 合法事件仍然正常落库。
  await repo.update({ ...task, title: '新的标题' }, 0, EVENT('e-valid-update', 't1', 'EDIT'));
  const event = connection.db.prepare("SELECT data FROM events WHERE id = 'e-valid-update'").get();
  assert.equal(JSON.parse(event.data).taskId, 't1');
}));

test('SQLite create 事件 id 冲突归一化为 ConstraintError 并回滚', () => withRepository(async ({ repo, connection }) => {
  await seed(repo, [[makeTask('t1')]]);

  await assert.rejects(
    () => repo.create(makeTask('t2'), EVENT('e-t1', 't2')),
    (error) => error.name === 'ConstraintError' && /e-t1/.test(error.message),
  );
  assert.equal(await repo.get('t2'), undefined);
  assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM events').get().count, 1);
  assert.equal(
    connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 't2'").get().count,
    0,
  );
}));

test('SQLite update 唯一冲突归一化为 ConstraintError 并回滚', () => withRepository(async ({ repo, connection }) => {
  const t1 = makeTask('t1', { occurrenceKey: 'key-1' });
  const t2 = makeTask('t2', { occurrenceKey: 'key-2' });
  await seed(repo, [[t1], [t2]]);
  const eventsBefore = connection.db.prepare('SELECT COUNT(*) AS count FROM events').get().count;

  // 更新为已被占用的 occurrenceKey：唯一索引冲突，整行保持不变。
  await assert.rejects(
    () => repo.update({ ...t1, occurrenceKey: 'key-2' }, 0, EVENT('e-occ-conflict', 't1', 'EDIT')),
    (error) => error.name === 'ConstraintError' && /occurrenceKey/.test(error.message),
  );
  const afterOccurrenceConflict = await repo.get('t1');
  assert.equal(afterOccurrenceConflict.occurrenceKey, 'key-1');
  assert.equal(afterOccurrenceConflict.revision, 0);
  assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM events').get().count, eventsBefore);

  // 事件 id 冲突：UPDATE 已执行，但事务必须把任务更新一起回滚。
  await assert.rejects(
    () => repo.update({ ...t1, title: '改名' }, 0, EVENT('e-t1', 't1', 'EDIT')),
    (error) => error.name === 'ConstraintError' && /e-t1/.test(error.message),
  );
  const unchanged = await repo.get('t1');
  assert.equal(unchanged.title, 't1');
  assert.equal(unchanged.revision, 0);
  assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM events').get().count, eventsBefore);

  // 合法更新仍然可用。
  const updated = await repo.update({ ...t1, title: '合法改名' }, 0, EVENT('e-valid', 't1', 'EDIT'));
  assert.equal(updated.revision, 1);
}));

test('SQLite createIfOccurrenceAbsent 唯一约束后回查返回已有任务', () => withRepository(async ({ repo }) => {
  await seed(repo, [[makeTask('occ1', { occurrenceKey: 'series:1' })]]);

  // 模拟预查询与写入之间的竞争：第一次查询返回 undefined，
  // 随后写入触发 occurrenceKey 唯一约束，catch 中的回查命中已有任务。
  const original = repo.findByOccurrenceKey.bind(repo);
  let lookups = 0;
  repo.findByOccurrenceKey = async (key) => {
    lookups += 1;
    if (lookups === 1) return undefined;
    return original(key);
  };

  const racing = makeTask('occ2', { occurrenceKey: 'series:1' });
  const result = await repo.createIfOccurrenceAbsent(racing, EVENT('e-occ2', 'occ2'));
  assert.equal(lookups, 2);
  assert.equal(result.created, false);
  assert.equal(result.task.id, 'occ1');
  assert.equal(await repo.get('occ2'), undefined);
}));

test('SQLite list 按 id 排序并支持条件过滤', () => withRepository(async ({ repo }) => {
  await seed(repo, [
    [makeTask('z')],
    [makeTask('a')],
    [makeTask('m')],
    [completedTask('done', NOW)],
  ]);

  assert.deepEqual((await repo.list()).map((task) => task.id), ['a', 'done', 'm', 'z']);
  assert.deepEqual((await repo.list({ lifecycle: 'todo' })).map((task) => task.id), ['a', 'm', 'z']);
  assert.deepEqual((await repo.list({ lifecycle: 'completed' })).map((task) => task.id), ['done']);
  assert.deepEqual(
    (await repo.list({ parentId: null, lifecycle: 'todo' })).map((task) => task.id),
    ['a', 'm', 'z'],
  );
}));

test('SQLite listTrashed 只返回回收站任务并按 trashedAt、id 排序', () => withRepository(async ({ repo }) => {
  const trashedA = { ...makeTask('a'), trashedAt: DAY1 };
  const trashedB = { ...makeTask('b'), trashedAt: DAY2 };
  const trashedD = { ...makeTask('d'), trashedAt: DAY1 };
  await seed(repo, [
    [trashedA],
    [trashedB],
    [makeTask('c')],
    [trashedD],
  ]);

  assert.deepEqual((await repo.listTrashed()).map((task) => task.id), ['a', 'd', 'b']);
}));

test('SQLite listScheduled 两端包含日期并应用条件', () => withRepository(async ({ repo }) => {
  await seed(repo, [
    [makeTask('b', { scheduledDate: '2026-12-02' })],
    [makeTask('a', { scheduledDate: '2026-12-01' })],
    [makeTask('c', { scheduledDate: '2026-12-03' })],
    [completedTask('done', NOW, { scheduledDate: '2026-12-02' })],
  ]);

  assert.deepEqual(
    (await repo.listScheduled('2026-12-01', '2026-12-02')).map((task) => task.id),
    ['a', 'b', 'done'],
  );
  assert.deepEqual(
    (await repo.listScheduled('2026-12-01', '2026-12-02', { lifecycle: 'todo' })).map((task) => task.id),
    ['a', 'b'],
  );
  // 起止日期都是闭区间：同一天查询命中。
  assert.deepEqual(
    (await repo.listScheduled('2026-12-01', '2026-12-01')).map((task) => task.id),
    ['a'],
  );
}));

test('SQLite listCompleted 与 listCreated 使用左闭右开区间', () => withRepository(async ({ repo }) => {
  await seed(repo, [
    [makeTask('created-1', {}, DAY1)],
    [makeTask('created-2', {}, DAY2)],
    [makeTask('created-3', {}, DAY3)],
    [completedTask('completed-1', DAY1)],
    [completedTask('completed-2', DAY2, { categoryId: 'sales' })],
    [completedTask('completed-3', DAY3)],
  ]);

  assert.deepEqual(
    (await repo.listCreated(DAY1, DAY3)).map((task) => task.id),
    ['created-1', 'created-2'],
  );
  assert.deepEqual(
    (await repo.listCreated(DAY1, DAY3, { lifecycle: 'todo' })).map((task) => task.id),
    ['created-1', 'created-2'],
  );
  assert.deepEqual(
    (await repo.listCompleted(DAY1, DAY3)).map((task) => task.id),
    ['completed-1', 'completed-2'],
  );
  assert.deepEqual(
    (await repo.listCompleted(DAY1, DAY3, { categoryId: 'sales' })).map((task) => task.id),
    ['completed-2'],
  );
}));

test('SQLite listByLifecycle 与 listByParent 按 id 排序并应用条件', () => withRepository(async ({ repo }) => {
  await seed(repo, [
    [makeTask('p')],
    [makeTask('z', { parentId: 'p' })],
    [makeTask('a', { parentId: 'p' })],
    [completedTask('c', NOW, { parentId: 'p' })],
    [makeTask('o')],
  ]);

  assert.deepEqual((await repo.listByParent('p')).map((task) => task.id), ['a', 'c', 'z']);
  assert.deepEqual(
    (await repo.listByParent('p', { lifecycle: 'todo' })).map((task) => task.id),
    ['a', 'z'],
  );
  assert.deepEqual(
    (await repo.listByLifecycle('todo')).map((task) => task.id),
    ['a', 'o', 'p', 'z'],
  );
  assert.deepEqual(
    (await repo.listByLifecycle('completed')).map((task) => task.id),
    ['c'],
  );
}));

test('SQLite listEventsByOccurredAt 按时间与类型过滤', () => withRepository(async ({ repo }) => {
  const t1 = makeTask('t1');
  const t2 = makeTask('t2');
  await repo.create(t1, EVENT('e1', 't1', 'CREATE', DAY1));
  await repo.create(t2, EVENT('e2', 't2', 'CREATE', DAY2));
  await repo.update({ ...t1, title: 't1 改名' }, 0, EVENT('e3', 't1', 'EDIT', DAY1));
  await repo.create(makeTask('t3'), EVENT('e4', 't3', 'CREATE', DAY3));

  assert.deepEqual(
    (await repo.listEventsByOccurredAt(DAY1, DAY3)).map((event) => event.id),
    ['e1', 'e3', 'e2'],
  );
  assert.deepEqual(
    (await repo.listEventsByOccurredAt(DAY1, DAY3, ['EDIT'])).map((event) => event.id),
    ['e3'],
  );
  assert.deepEqual(
    (await repo.listEventsByOccurredAt(DAY1, DAY3, [])).map((event) => event.id),
    [],
  );
  // 上界是开区间，DAY3 的事件不会命中。
  assert.deepEqual(
    (await repo.listEventsByOccurredAt(DAY3, DAY3)).map((event) => event.id),
    [],
  );
}));

test('SQLite getMany 保持入参顺序并跳过缺失 id', () => withRepository(async ({ repo }) => {
  await seed(repo, [[makeTask('z')], [makeTask('a')]]);

  assert.deepEqual((await repo.getMany(['z', 'missing', 'a'])).map((task) => task.id), ['z', 'a']);
  assert.deepEqual(await repo.getMany([]), []);
  await assert.rejects(
    () => repo.getMany('a'),
    (error) => error.name === 'ValidationError',
  );
  assert.equal(await repo.get('missing'), undefined);
}));

test('SQLite search 空查询排除回收站、大小写不敏感且不返回不匹配任务', () => withRepository(async ({ repo, connection }) => {
  await seed(repo, [
    [makeTask('s1', { title: '客户报价' })],
    [makeTask('s2', { title: '内部复盘', description: '销售复盘记录' })],
    [{ ...makeTask('s3', { title: '客户报价备份' }), trashedAt: NOW }],
    [makeTask('case1', { title: 'Client Report' })],
  ]);

  assert.deepEqual(
    (await repo.search('')).map((task) => task.id),
    ['case1', 's1', 's2'],
  );
  assert.deepEqual((await repo.search('报价')).map((task) => task.id), ['s1']);
  assert.deepEqual((await repo.search('CLIENT')).map((task) => task.id), ['case1']);
  assert.deepEqual((await repo.search('销售复盘')).map((task) => task.id), ['s2']);
  // 命中回收站任务时也必须排除。
  assert.deepEqual((await repo.search('备份')).map((task) => task.id), []);
  assert.deepEqual((await repo.search('不存在的词')).map((task) => task.id), []);

  // 更新标题后重建索引：旧 gram 必须删除，新 gram 必须可检索。
  const updated = await repo.update(
    { ...makeTask('s1', { title: '供应商跟进' }), revision: 0 },
    0,
    EVENT('e-s1-edit', 's1', 'EDIT'),
  );
  assert.deepEqual((await repo.search('报价')).map((task) => task.id), []);
  assert.deepEqual((await repo.search('供应商')).map((task) => task.id), ['s1']);

  const stale = connection.db.prepare(
    "SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 's1' AND gram = '报价'",
  ).get();
  assert.equal(stale.count, 0);
  const indexed = connection.db.prepare(
    "SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 's1'",
  ).get();
  assert.equal(indexed.count, createSearchIndexRecord(updated).grams.length);
}));

test('SQLite createIfOccurrenceAbsent 返回已有任务并归一化唯一约束冲突', () => withRepository(async ({ repo }) => {
  const first = createTask(
    { title: '重复任务', seriesId: 'series-1', occurrenceKey: 'series-1:2026-12-03' },
    NOW,
    'occ1',
  );
  const second = createTask(
    { title: '重复任务', seriesId: 'series-1', occurrenceKey: 'series-1:2026-12-03' },
    NOW,
    'occ2',
  );

  const created = await repo.createIfOccurrenceAbsent(first, EVENT('e-occ1', 'occ1'));
  assert.equal(created.created, true);
  assert.equal(created.task.id, 'occ1');

  const skipped = await repo.createIfOccurrenceAbsent(second, EVENT('e-occ2', 'occ2'));
  assert.equal(skipped.created, false);
  assert.equal(skipped.task.id, 'occ1');
  assert.equal(await repo.get('occ2'), undefined);

  // 预先查询没有命中 occurrenceKey，但 id 重复时必须归一化为 ConstraintError。
  const duplicateId = createTask({ title: '另一个任务', occurrenceKey: 'unique-key-2' }, NOW, 'occ1');
  await assert.rejects(
    () => repo.createIfOccurrenceAbsent(duplicateId, EVENT('e-occ-dup', 'occ1')),
    (error) => error.name === 'ConstraintError',
  );

  // 直接创建重复 id 或重复 occurrenceKey 也返回 ConstraintError。
  await assert.rejects(
    () => repo.create(first, EVENT('e-occ-dup-2', 'occ1')),
    (error) => error.name === 'ConstraintError',
  );
  const duplicateKey = createTask(
    { title: '重复键', occurrenceKey: 'series-1:2026-12-03' },
    NOW,
    'occ3',
  );
  await assert.rejects(
    () => repo.create(duplicateKey, EVENT('e-occ3', 'occ3')),
    (error) => error.name === 'ConstraintError',
  );
}));

test('SQLite permanentlyDelete 删除回收站任务及其事件、搜索索引与资料关联', () => withRepository(async ({ repo, connection }) => {
  const task = { ...makeTask('t1', { title: '客户报价' }), trashedAt: NOW };
  await seed(repo, [[task]]);
  connection.db.prepare('INSERT INTO task_resources (taskId, resourceId, position, createdAt) VALUES (?, ?, ?, ?)')
    .run('t1', 'r1', 0, NOW);
  assert.ok(connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 't1'").get().count > 0);

  const deleted = await repo.permanentlyDelete('t1', 0);
  assert.deepEqual(deleted, task);
  assert.equal(await repo.get('t1'), undefined);
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM events WHERE taskId = 't1'").get().count, 0);
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 't1'").get().count, 0);
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM task_resources WHERE taskId = 't1'").get().count, 0);
}));

test('SQLite permanentlyDelete 校验 revision、回收站状态与子任务', () => withRepository(async ({ repo, connection }) => {
  await seed(repo, [
    [makeTask('active')],
    [{ ...makeTask('parent'), trashedAt: NOW }],
    [makeTask('child', { parentId: 'parent' })],
  ]);

  await assert.rejects(
    () => repo.permanentlyDelete('active', 0),
    (error) => error.name === 'ValidationError' && error.message === '只能永久删除回收站中的任务',
  );
  await assert.rejects(
    () => repo.permanentlyDelete('parent', 0),
    (error) => error.name === 'ValidationError' && error.message === '请先删除子任务后再永久删除父任务',
  );
  assert.ok(await repo.get('active'));
  assert.ok(await repo.get('parent'));
  assert.ok(await repo.get('child'));

  await assert.rejects(
    () => repo.permanentlyDelete('active', 9),
    (error) => error.name === 'ConflictError' && error.taskId === 'active',
  );
  await assert.rejects(
    () => repo.permanentlyDelete('missing', 0),
    (error) => error.name === 'ConflictError' && error.taskId === 'missing',
  );
  assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM tasks').get().count, 3);
}));

test('SQLite deleteCreated 只撤销未开始任务且不触碰资料关联', () => withRepository(async ({ repo, connection }) => {
  await seed(repo, [[makeTask('draft', { title: '草稿' })]]);
  connection.db.prepare('INSERT INTO task_resources (taskId, resourceId, position, createdAt) VALUES (?, ?, ?, ?)')
    .run('draft', 'r1', 0, NOW);

  const deleted = await repo.deleteCreated('draft', 0);
  assert.equal(deleted.id, 'draft');
  assert.equal(deleted.title, '草稿');
  assert.equal(await repo.get('draft'), undefined);
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM events WHERE taskId = 'draft'").get().count, 0);
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 'draft'").get().count, 0);
  // IndexedDB 的 deleteCreated 不删除 taskResources，SQLite 保持一致。
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM task_resources WHERE taskId = 'draft'").get().count, 1);

  await seed(repo, [
    [{ ...makeTask('started'), lifecycle: 'in_progress' }],
    [{ ...makeTask('trashed'), trashedAt: NOW }],
  ]);
  await assert.rejects(
    () => repo.deleteCreated('started', 0),
    (error) => error.name === 'ValidationError' && error.message === '只能撤销尚未开始的任务创建',
  );
  await assert.rejects(
    () => repo.deleteCreated('trashed', 0),
    (error) => error.name === 'ValidationError' && error.message === '只能撤销尚未开始的任务创建',
  );
  await assert.rejects(
    () => repo.deleteCreated('started', 5),
    (error) => error.name === 'ConflictError' && error.taskId === 'started',
  );
  assert.ok(await repo.get('started'));
  assert.ok(await repo.get('trashed'));
}));

test('SQLite 分类创建、读取、排序与更新缺失校验', () => withRepository(async ({ repo }) => {
  const created = await repo.createCategory({ id: 'c2', name: '  销售  ' });
  assert.deepEqual(created, { id: 'c2', name: '销售' });
  await repo.createCategory({ id: 'c1', name: '行政' });

  assert.deepEqual((await repo.listCategories()).map((category) => category.id), ['c1', 'c2']);
  assert.deepEqual(await repo.getCategory('c1'), { id: 'c1', name: '行政' });
  assert.equal(await repo.getCategory('missing'), undefined);

  const updated = await repo.updateCategory({ id: 'c1', name: ' 行政人事 ' });
  assert.deepEqual(updated, { id: 'c1', name: '行政人事' });
  assert.deepEqual(await repo.getCategory('c1'), { id: 'c1', name: '行政人事' });

  await assert.rejects(
    () => repo.updateCategory({ id: 'missing', name: '不存在' }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => repo.createCategory({ id: 'c2', name: '重复' }),
    (error) => error.name === 'ConstraintError' && /c2/.test(error.message),
  );
  await assert.rejects(
    () => repo.createCategory({ id: 'blank', name: '   ' }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => repo.createCategory({ id: '', name: '空 id' }),
    (error) => error.name === 'ValidationError',
  );
}));

test('SQLite deleteCategoryAndMoveTasks 迁移任务、递增 revision 并写入事件与搜索索引', () => withRepository(async ({ repo, connection }) => {
  await repo.createCategory({ id: 'c1', name: '销售' });
  await repo.createCategory({ id: 'c2', name: '售后' });
  await seed(repo, [
    [makeTask('t2', { title: '合同', categoryId: 'c1' })],
    [makeTask('t1', { title: '报价', categoryId: 'c1' })],
    [makeTask('t3', { title: '无关', categoryId: 'c2' })],
  ]);

  const migrated = await repo.deleteCategoryAndMoveTasks('c1', 'c2', {
    updatedAt: NOW,
    createEvent: (item) => ({
      id: `m-${item.id}`,
      taskId: item.id,
      type: 'EDIT',
      occurredAt: NOW,
      detail: { fromCategoryId: 'c1', toCategoryId: 'c2' },
    }),
  });

  assert.deepEqual(migrated.map(({ task }) => task.id), ['t1', 't2']);
  for (const { task, event } of migrated) {
    assert.equal(task.categoryId, 'c2');
    assert.equal(task.revision, 1);
    assert.equal(task.updatedAt, NOW);
    assert.equal(event.taskId, task.id);
    assert.equal(event.type, 'EDIT');
  }

  const moved = await repo.get('t1');
  assert.equal(moved.categoryId, 'c2');
  assert.equal(moved.revision, 1);
  assert.equal((await repo.get('t3')).categoryId, 'c2');
  assert.equal(await repo.getCategory('c1'), undefined);
  const persisted = connection.db.prepare("SELECT data FROM events WHERE id = 'm-t1'").get();
  assert.equal(JSON.parse(persisted.data).taskId, 't1');
  assert.ok(connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 't1'").get().count > 0);
  assert.deepEqual((await repo.search('报价')).map((task) => task.id), ['t1']);
}));

test('SQLite deleteCategoryAndMoveTasks 拒绝未知分类、未知目标与无效事件工厂', () => withRepository(async ({ repo, connection }) => {
  await repo.createCategory({ id: 'c1', name: '销售' });
  await seed(repo, [[makeTask('t1', { categoryId: 'c1' })]]);
  const eventFactory = (item) => ({ id: `m-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: null });

  await assert.rejects(
    () => repo.deleteCategoryAndMoveTasks('missing', null, { updatedAt: NOW, createEvent: eventFactory }),
    (error) => error.name === 'ValidationError' && error.message === '分类不存在',
  );
  await assert.rejects(
    () => repo.deleteCategoryAndMoveTasks('c1', 'missing', { updatedAt: NOW, createEvent: eventFactory }),
    (error) => error.name === 'ValidationError' && error.message === '分类不存在',
  );
  await assert.rejects(
    () => repo.deleteCategoryAndMoveTasks('c1', null, { updatedAt: NOW }),
    (error) => error.name === 'ValidationError' && error.message === '分类迁移需要事件创建函数',
  );
  // 事件工厂的校验在事务开启前完成。
  assert.equal(connection.inTransaction, 0);
  assert.ok(await repo.getCategory('c1'));
  assert.equal((await repo.get('t1')).categoryId, 'c1');
  assert.equal((await repo.get('t1')).revision, 0);
}));

test('SQLite deleteCategoryAndMoveTasks 事件归属校验失败时整体回滚', () => withRepository(async ({ repo, connection }) => {
  await repo.createCategory({ id: 'c1', name: '销售' });
  await seed(repo, [
    [makeTask('t1', { categoryId: 'c1' })],
    [makeTask('t2', { categoryId: 'c1' })],
  ]);

  await assert.rejects(
    () => repo.deleteCategoryAndMoveTasks('c1', null, {
      updatedAt: NOW,
      createEvent: (item) => ({
        id: `m-${item.id}`,
        taskId: item.id === 't2' ? 'other' : item.id,
        type: 'EDIT',
        occurredAt: NOW,
        detail: null,
      }),
    }),
    (error) => error.name === 'ValidationError' && error.message === 'event.taskId 必须与任务一致',
  );

  assert.ok(await repo.getCategory('c1'));
  assert.equal((await repo.get('t1')).categoryId, 'c1');
  assert.equal((await repo.get('t1')).revision, 0);
  assert.equal((await repo.get('t2')).categoryId, 'c1');
  assert.equal((await repo.get('t2')).revision, 0);
  assert.equal(
    connection.db.prepare("SELECT COUNT(*) AS count FROM events WHERE id IN ('m-t1', 'm-t2')").get().count,
    0,
  );
  assert.equal(connection.inTransaction, 0);
}));

test('SQLite exportAll 返回按各表 id 排序的完整快照', () => withRepository(async ({ repo, connection }) => {
  await repo.createCategory({ id: 'c2', name: '销售' });
  await repo.createCategory({ id: 'c1', name: '行政' });
  await seed(repo, [[makeTask('b')], [makeTask('a')]]);
  await repo.update({ ...makeTask('a'), title: '改名' }, 0, EVENT('e-a-edit', 'a', 'EDIT'));
  connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
    .run('tag2', '客户', JSON.stringify({ id: 'tag2', name: '客户' }));
  connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
    .run('tag1', '内部', JSON.stringify({ id: 'tag1', name: '内部' }));
  connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
    .run('rt2', 1, JSON.stringify({ id: 'rt2', active: true }));
  connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
    .run('rt1', 0, JSON.stringify({ id: 'rt1', active: false }));

  const snapshot = await repo.exportAll();
  assert.deepEqual(Object.keys(snapshot), ['tasks', 'categories', 'events', 'tags', 'recurringTemplates']);
  assert.deepEqual(snapshot.tasks.map((task) => task.id), ['a', 'b']);
  assert.equal(snapshot.tasks[0].title, '改名');
  assert.deepEqual(snapshot.categories.map((category) => category.id), ['c1', 'c2']);
  assert.deepEqual(snapshot.events.map((event) => event.id), ['e-a', 'e-a-edit', 'e-b']);
  assert.deepEqual(snapshot.tags.map((tag) => tag.id), ['tag1', 'tag2']);
  assert.deepEqual(snapshot.recurringTemplates.map((template) => template.id), ['rt1', 'rt2']);
}));

test('SQLite replaceAll 与 exportAll 往返一致并重建搜索索引', () => withRepository(async ({ repo, connection }) => {
  await repo.createCategory({ id: 'c1', name: '销售' });
  const task = makeTask('t1', { title: '客户报价', categoryId: 'c1' });
  await seed(repo, [[task]]);
  await repo.update({ ...task, title: '客户报价二版' }, 0, EVENT('e-edit', 't1', 'EDIT'));
  connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
    .run('tag1', '客户', JSON.stringify({ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW }));
  connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
    .run('rt1', 1, JSON.stringify({ id: 'rt1', active: true, title: '每日复盘' }));

  const snapshot = await repo.exportAll();
  await repo.replaceAll(snapshot);
  assert.deepEqual(await repo.exportAll(), snapshot);
  assert.deepEqual((await repo.search('报价')).map((item) => item.id), ['t1']);
  assert.equal((await repo.get('t1')).categoryId, 'c1');
  assert.equal((await repo.getCategory('c1')).name, '销售');

  // 整库替换会清除快照之外的数据。
  await repo.replaceAll({
    tasks: [makeTask('new')],
    categories: [],
    events: [EVENT('e-new', 'new')],
    tags: [],
    recurringTemplates: [],
  });
  assert.equal(await repo.get('t1'), undefined);
  assert.equal(await repo.getCategory('c1'), undefined);
  assert.equal((await repo.get('new')).id, 'new');
  assert.equal(connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 't1'").get().count, 0);
  assert.ok(connection.db.prepare("SELECT COUNT(*) AS count FROM search_grams WHERE task_id = 'new'").get().count > 0);
}));

test('SQLite replaceAll 拒绝无效快照并保持原数据不变', () => withRepository(async ({ repo }) => {
  await repo.createCategory({ id: 'c1', name: '销售' });
  await seed(repo, [[makeTask('keep', { title: '保留', categoryId: 'c1' })]]);
  const before = await repo.exportAll();

  for (const invalid of [null, [], 'snapshot']) {
    await assert.rejects(
      () => repo.replaceAll(invalid),
      (error) => error.name === 'ValidationError' && error.message === 'snapshot 必须是对象',
    );
  }
  await assert.rejects(
    () => repo.replaceAll({ tasks: [{ ...makeTask('bad'), title: '' }] }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => repo.replaceAll({ categories: [{ id: '', name: '空' }] }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => repo.replaceAll({ tasks: [], events: [EVENT('e-orphan', 'missing')] }),
    (error) => error.name === 'ValidationError' && error.message === 'event.taskId 必须引用快照中的任务',
  );
  await assert.rejects(
    () => repo.replaceAll({ events: [{ id: 'e-bad', taskId: 'missing', type: 'CREATE', occurredAt: NOW, detail: null }] }),
    (error) => error.name === 'ValidationError' && error.message === 'event.taskId 必须引用快照中的任务',
  );

  assert.deepEqual(await repo.exportAll(), before);
}));

test('SQLite replaceAll 唯一约束失败时回滚并保留原数据', () => withRepository(async ({ repo, connection }) => {
  await repo.createCategory({ id: 'c1', name: '销售' });
  await seed(repo, [[makeTask('keep', { title: '保留', categoryId: 'c1' })]]);
  const before = await repo.exportAll();

  const duplicateOccurrence = [
    makeTask('d1', { occurrenceKey: 'same-key' }),
    makeTask('d2', { occurrenceKey: 'same-key' }),
  ];
  await assert.rejects(
    () => repo.replaceAll({ tasks: duplicateOccurrence, events: [] }),
    (error) => error.name === 'ConstraintError',
  );
  await assert.rejects(
    () => repo.replaceAll({ tasks: [makeTask('dup'), makeTask('dup')], events: [] }),
    (error) => error.name === 'ConstraintError',
  );

  assert.equal(connection.inTransaction, 0);
  assert.deepEqual(await repo.exportAll(), before);
}));

test('SQLite findByOccurrenceKey 对空值与不存在的键返回 undefined', () => withRepository(async ({ repo }) => {
  assert.equal(await repo.findByOccurrenceKey(null), undefined);
  assert.equal(await repo.findByOccurrenceKey(undefined), undefined);
  assert.equal(await repo.findByOccurrenceKey('absent'), undefined);

  const recurring = createTask({ title: '循环', occurrenceKey: 'recurring:1' }, NOW, 'r1');
  await seed(repo, [[recurring]]);
  assert.equal((await repo.findByOccurrenceKey('recurring:1')).id, 'r1');
}));
