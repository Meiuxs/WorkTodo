import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { SqliteResourceRepository } from '../../server/storage/sqlite/resource-repository.js';
import { SqliteTaskRepository } from '../../server/storage/sqlite/task-repository.js';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';
const LATER = '2026-12-04T08:00:00.000Z';
const EARLIER = '2026-12-02T08:00:00.000Z';

// 每个用例独立临时目录，避免 SQLite 文件和迁移锁互相影响。
async function withRepository(body) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-resource-'));
  const connection = await openDatabase({ dataDir });
  try {
    await body({
      connection,
      repo: new SqliteResourceRepository({ connection }),
      tasks: new SqliteTaskRepository({ connection }),
    });
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
}

function snippet(id, overrides = {}) {
  return {
    id,
    type: 'snippet',
    title: `标题 ${id}`,
    note: '',
    url: null,
    fileName: null,
    mimeType: null,
    size: null,
    lastModified: null,
    storageMode: null,
    blob: null,
    content: `内容 ${id}`,
    createdAt: NOW,
    updatedAt: NOW,
    revision: 0,
    ...overrides,
  };
}

function copyFile(id, { blob, mimeType = 'text/plain', size = 0 } = {}) {
  return {
    id,
    type: 'file',
    title: `文件 ${id}`,
    note: '',
    url: null,
    fileName: `${id}.txt`,
    mimeType,
    size,
    lastModified: null,
    storageMode: 'copy',
    blob,
    content: null,
    createdAt: NOW,
    updatedAt: NOW,
    revision: 0,
  };
}

function referenceFile(id, overrides = {}) {
  return {
    ...copyFile(id, { blob: null, size: 0 }),
    storageMode: 'reference',
    ...overrides,
  };
}

function urlResource(id, overrides = {}) {
  return {
    ...snippet(id, { content: null }),
    type: 'url',
    url: 'https://example.com/hello',
    ...overrides,
  };
}

async function seedTask(tasks, id) {
  await tasks.create(
    createTask({ title: `任务 ${id}` }, NOW, id),
    { id: `event-${id}`, taskId: id, type: 'CREATE', occurredAt: NOW, detail: null },
  );
}

async function blobBytes(blob) {
  return new Uint8Array(await blob.arrayBuffer());
}

// ---------- 创建与读取 ----------

test('资料创建、metadata 形状与 Blob 往返（文本与二进制）', () => withRepository(async ({ repo }) => {
  const textBlob = new Blob(['hello'], { type: 'text/plain' });
  const created = await repo.create(snippet('r1', {
    mimeType: 'text/plain', size: 5, storageMode: 'copy', blob: textBlob,
  }));
  assert.equal(created.id, 'r1');
  assert.equal(await created.blob.text(), 'hello');

  const metadata = await repo.get('r1');
  assert.equal(metadata.blob, null);
  assert.equal(metadata.copyIncluded, false);
  assert.equal(metadata.storageMode, 'copy');
  assert.equal(metadata.size, 5);

  const withBlob = await repo.get('r1', { includeBlob: true });
  assert.equal(withBlob.blob.type, 'text/plain');
  assert.equal(await withBlob.blob.text(), 'hello');

  const bytes = new Uint8Array([0, 1, 2, 255]);
  await repo.create(copyFile('bin', {
    blob: new Blob([bytes], { type: 'application/octet-stream' }),
    mimeType: 'application/octet-stream',
    size: bytes.length,
  }));
  const binary = await repo.get('bin', { includeBlob: true });
  assert.equal(binary.blob.type, 'application/octet-stream');
  assert.deepEqual(await blobBytes(binary.blob), bytes);

  // 没有存储 Blob 时 includeBlob 仍然返回 blob: null。
  await repo.create(snippet('plain'));
  const plain = await repo.get('plain', { includeBlob: true });
  assert.equal(plain.blob, null);
  assert.equal((await repo.get('missing')), undefined);

  await assert.rejects(
    () => repo.create(snippet('r1', { title: '重复' })),
    (error) => error.name === 'ConstraintError',
  );
  assert.equal((await repo.get('r1')).title, '标题 r1');
}));

test('资料创建拒绝非法数据且不写入', () => withRepository(async ({ repo }) => {
  await assert.rejects(() => repo.create(null), (error) => error.name === 'ValidationError');
  await assert.rejects(() => repo.create(snippet('bad', { title: '   ' })), (error) => error.name === 'ValidationError');
  assert.equal(await repo.get('bad'), undefined);
}));

// ---------- 更新 ----------

test('资料更新校验 revision、缺失、Blob 替换与移除', () => withRepository(async ({ repo }) => {
  const first = new Blob(['v1'], { type: 'text/plain' });
  const second = new Blob(['v2'], { type: 'text/plain' });
  await repo.create(copyFile('f1', { blob: first, size: 2 }));

  const replaced = await repo.update({
    ...copyFile('f1', { blob: second, size: 2 }),
    revision: 1,
    updatedAt: LATER,
  });
  assert.equal(replaced.revision, 1);
  assert.equal(await replaced.blob.text(), 'v2');
  const stored = await repo.get('f1', { includeBlob: true });
  assert.equal(stored.revision, 1);
  assert.equal(stored.updatedAt, LATER);
  assert.equal(await stored.blob.text(), 'v2');

  await assert.rejects(
    () => repo.update({ ...copyFile('f1', { blob: second, size: 2 }), revision: 1, updatedAt: LATER }, 99),
    (error) => error.name === 'ConflictError',
  );
  assert.equal(await (await repo.get('f1', { includeBlob: true })).blob.text(), 'v2');

  await assert.rejects(
    () => repo.update({ ...snippet('missing'), revision: 1 }),
    (error) => error.name === 'ValidationError' && error.message === '资料 missing 不存在',
  );

  // 非 Blob 的新 revision 会移除旧 Blob。
  const removed = await repo.update({
    ...referenceFile('f1'),
    revision: 2,
    updatedAt: LATER,
  }, 1);
  assert.equal(removed.blob, null);
  const afterRemoval = await repo.get('f1', { includeBlob: true });
  assert.equal(afterRemoval.blob, null);
  assert.equal(afterRemoval.storageMode, 'reference');
}));

// ---------- 列表与筛选 ----------

test('资料列表支持类型、文本、未挂载筛选并按 updatedAt 倒序', () => withRepository(async ({ repo, tasks }) => {
  await seedTask(tasks, 't1');
  await repo.create(urlResource('u1', { updatedAt: LATER }));
  await repo.create(snippet('n1', { note: '包含 Hello 关键词', updatedAt: NOW }));
  await repo.create(referenceFile('f1', { title: '报告文件', fileName: 'report.txt', updatedAt: NOW }));
  await repo.create(snippet('c1', { content: '特殊内容 ALPHA', updatedAt: NOW }));
  await repo.create(snippet('b1', { updatedAt: EARLIER }));
  await repo.create(snippet('a1', { updatedAt: EARLIER }));

  assert.deepEqual((await repo.list()).map((item) => item.id), ['u1', 'c1', 'f1', 'n1', 'a1', 'b1']);
  assert.deepEqual((await repo.list({ type: 'snippet' })).map((item) => item.id), ['c1', 'n1', 'a1', 'b1']);
  assert.deepEqual((await repo.list({ text: 'hello' })).map((item) => item.id), ['u1', 'n1']);
  assert.deepEqual((await repo.list({ text: 'alpha' })).map((item) => item.id), ['c1']);
  assert.deepEqual((await repo.list({ text: 'REPORT' })).map((item) => item.id), ['f1']);
  assert.deepEqual((await repo.list({ text: '报告' })).map((item) => item.id), ['f1']);

  await repo.attachTask('t1', 'u1');
  await repo.attachTask('t1', 'n1');
  assert.deepEqual(
    (await repo.list({ unattachedOnly: true })).map((item) => item.id),
    ['c1', 'f1', 'a1', 'b1'],
  );
  assert.equal((await repo.list()).find((item) => item.id === 'u1').blob, null);
}));

// ---------- 任务关联 ----------

test('资料挂载任务幂等、按位置排序，并校验任务与资料存在性', () => withRepository(async ({ repo, tasks, connection }) => {
  await seedTask(tasks, 't1');
  await seedTask(tasks, 't2');
  for (const id of ['r1', 'r2', 'r3']) await repo.create(snippet(id));

  await repo.attachTask('t1', 'r2');
  await repo.attachTask('t1', 'r1');
  assert.deepEqual((await repo.listForTask('t1')).map((item) => item.id), ['r2', 'r1']);
  assert.equal(
    connection.db.prepare('SELECT position FROM task_resources WHERE taskId = ? AND resourceId = ?').get('t1', 'r2').position,
    0,
  );
  assert.equal(
    connection.db.prepare('SELECT position FROM task_resources WHERE taskId = ? AND resourceId = ?').get('t1', 'r1').position,
    1,
  );

  // 幂等：重复挂载不新增记录也不改变位置。
  await repo.attachTask('t1', 'r2');
  assert.deepEqual((await repo.listForTask('t1')).map((item) => item.id), ['r2', 'r1']);
  assert.equal(
    connection.db.prepare('SELECT COUNT(*) AS n FROM task_resources WHERE taskId = ?').get('t1').n,
    2,
  );

  await repo.attachTask('t2', 'r1');
  // t2 的 r1 位置为 0，t1 的 r1 位置为 1，跨任务也按 position 排序。
  assert.deepEqual(await repo.listTaskIds('r1'), ['t2', 't1']);
  assert.deepEqual(await repo.listTaskIds('r2'), ['t1']);
  assert.deepEqual(await repo.listTaskIds('missing'), []);
  assert.deepEqual(await repo.listForTask('missing'), []);

  await assert.rejects(
    () => repo.attachTask('', 'r1'),
    (error) => error.name === 'ValidationError' && error.message === 'taskId 不能为空',
  );
  await assert.rejects(
    () => repo.attachTask(null, 'r1'),
    (error) => error.name === 'ValidationError' && error.message === 'taskId 不能为空',
  );
  await assert.rejects(
    () => repo.attachTask('missing', 'r1'),
    (error) => error.name === 'ValidationError' && error.message === '任务 missing 不存在',
  );
  await assert.rejects(
    () => repo.attachTask('t1', 'missing'),
    (error) => error.name === 'ValidationError' && error.message === '资料 missing 不存在',
  );

  await repo.detachTask('t1', 'r2');
  assert.deepEqual((await repo.listForTask('t1')).map((item) => item.id), ['r1']);
  // 移除不存在的关联是空操作。
  await repo.detachTask('t1', 'r2');
  await repo.detachTask('missing', 'r1');
}));

test('删除资料会移除关联、Blob 与资料本身，缺失时抛错', () => withRepository(async ({ repo, tasks, connection }) => {
  await seedTask(tasks, 't1');
  await repo.create(copyFile('f1', { blob: new Blob(['bye'], { type: 'text/plain' }), size: 3 }));
  await repo.attachTask('t1', 'f1');
  assert.deepEqual(await repo.listTaskIds('f1'), ['t1']);
  assert.notEqual(connection.db.prepare('SELECT id FROM resource_blobs WHERE id = ?').get('f1'), undefined);

  await repo.delete('f1');
  assert.equal(await repo.get('f1'), undefined);
  assert.equal(connection.db.prepare('SELECT id FROM resource_blobs WHERE id = ?').get('f1'), undefined);
  assert.deepEqual(await repo.listTaskIds('f1'), []);
  assert.deepEqual(await repo.listForTask('t1'), []);

  await assert.rejects(
    () => repo.delete('missing'),
    (error) => error.name === 'ValidationError' && error.message === '资料 missing 不存在',
  );
}));

// ---------- 导出与整体替换 ----------

test('exportAll 可选择包含 Blob，replaceAll 往返后数据一致', () => withRepository(async ({ repo, tasks }) => {
  await seedTask(tasks, 't1');
  await repo.create(copyFile('f1', { blob: new Blob(['one'], { type: 'text/plain' }), size: 3, updatedAt: LATER }));
  await repo.create(snippet('s1', { blob: new Blob(['two'], { type: 'text/plain' }), storageMode: 'copy', updatedAt: NOW }));
  await repo.attachTask('t1', 's1');
  await repo.attachTask('t1', 'f1');

  const withoutBlobs = await repo.exportAll();
  assert.deepEqual(withoutBlobs.resources.map((item) => item.id), ['f1', 's1']);
  assert.equal(withoutBlobs.resources[0].blob, null);
  assert.deepEqual(
    withoutBlobs.taskResources
      .map((item) => [item.taskId, item.resourceId, item.position])
      .sort((left, right) => left[2] - right[2]),
    [['t1', 's1', 0], ['t1', 'f1', 1]],
  );

  const withBlobs = await repo.exportAll({ includeBlobs: true });
  const byId = new Map(withBlobs.resources.map((item) => [item.id, item]));
  assert.equal(await byId.get('f1').blob.text(), 'one');
  assert.equal(await byId.get('s1').blob.text(), 'two');

  // 往返：把导出的快照原样写回。
  await repo.replaceAll(withBlobs);
  const roundTrip = await repo.exportAll({ includeBlobs: true });
  const roundTripById = new Map(roundTrip.resources.map((item) => [item.id, item]));
  assert.deepEqual(roundTrip.resources.map((item) => item.id), ['f1', 's1']);
  assert.equal(await roundTripById.get('f1').blob.text(), 'one');
  assert.equal(await roundTripById.get('s1').blob.text(), 'two');
  assert.deepEqual(roundTrip.taskResources, withBlobs.taskResources);
  assert.deepEqual((await repo.listForTask('t1')).map((item) => item.id), ['s1', 'f1']);
}));

test('replaceAll 校验 taskResources 引用与重复并保持原数据', () => withRepository(async ({ repo }) => {
  await repo.create(snippet('keep'));
  const before = await repo.exportAll();

  await assert.rejects(
    () => repo.replaceAll({
      resources: [snippet('r1')],
      taskResources: [{ taskId: 't1', resourceId: 'missing', position: 0, createdAt: NOW }],
    }),
    (error) => error.name === 'ValidationError' && error.message === 'taskResources 必须引用备份中的资料',
  );
  await assert.rejects(
    () => repo.replaceAll({
      resources: [snippet('r1')],
      taskResources: [null],
    }),
    (error) => error.name === 'ValidationError' && error.message === 'taskResources 必须引用备份中的资料',
  );
  await assert.rejects(
    () => repo.replaceAll({
      resources: [snippet('r1')],
      taskResources: [
        { taskId: 't1', resourceId: 'r1', position: 0, createdAt: NOW },
        { taskId: 't1', resourceId: 'r1', position: 1, createdAt: NOW },
      ],
    }),
    (error) => error.name === 'ValidationError' && error.message === 'taskResources 不能重复',
  );
  await assert.rejects(
    () => repo.replaceAll({
      resources: [snippet('r1')],
      taskResources: [{ taskId: 7, resourceId: 'r1', position: 0, createdAt: NOW }],
    }),
    (error) => error.name === 'ValidationError' && error.message === 'taskResources 必须引用备份中的资料',
  );
  await assert.rejects(
    () => repo.replaceAll({ resources: [snippet('bad', { title: '' })] }),
    (error) => error.name === 'ValidationError',
  );

  assert.deepEqual((await repo.exportAll()).resources, before.resources);
  assert.deepEqual((await repo.exportAll()).taskResources, before.taskResources);
}));

test('replaceAll 唯一约束失败会回滚且保留原数据', () => withRepository(async ({ repo }) => {
  await repo.create(snippet('keep'));
  const before = await repo.list();

  await assert.rejects(
    () => repo.replaceAll({ resources: [snippet('dup'), snippet('dup')] }),
    (error) => error.name === 'ConstraintError',
  );
  assert.deepEqual((await repo.list()).map((item) => item.id), before.map((item) => item.id));
}));
