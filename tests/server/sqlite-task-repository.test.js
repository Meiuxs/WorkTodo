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

test('SQLite findByOccurrenceKey 对空值与不存在的键返回 undefined', () => withRepository(async ({ repo }) => {
  assert.equal(await repo.findByOccurrenceKey(null), undefined);
  assert.equal(await repo.findByOccurrenceKey(undefined), undefined);
  assert.equal(await repo.findByOccurrenceKey('absent'), undefined);

  const recurring = createTask({ title: '循环', occurrenceKey: 'recurring:1' }, NOW, 'r1');
  await seed(repo, [[recurring]]);
  assert.equal((await repo.findByOccurrenceKey('recurring:1')).id, 'r1');
}));
