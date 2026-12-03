import assert from 'node:assert/strict';
import test from 'node:test';

import { createTask } from '../../src/domain/task.js';
import {
  InMemoryRecurringTemplateRepository,
  InMemoryResourceRepository,
  InMemoryTagRepository,
  InMemoryTaskRepository,
} from '../helpers/fakes.js';

const NOW = '2026-12-03T08:00:00.000Z';
const TEMPLATE = (id, title) => ({
  id, active: true, title,
  scheduledDate: '2026-12-03',
  recurrence: { frequency: 'daily', interval: 1 },
  createdAt: NOW,
  updatedAt: NOW,
});
const RESOURCE = (overrides = {}) => ({
  id: 'r1', type: 'snippet', title: 'A', note: '', url: null, fileName: null,
  mimeType: null, size: null, content: 'body', storageMode: null, revision: 0,
  createdAt: NOW, updatedAt: NOW, blob: null, copyIncluded: null,
  ...overrides,
});
const EVENT = (task) => ({
  id: `d-${task.id}`, taskId: task.id, type: 'EDIT', occurredAt: NOW, detail: null,
});

class ThrowingUpdateTaskRepository {
  #inner;
  #calls = 0;

  constructor(inner) { this.#inner = inner; }

  exportAll(...args) { return this.#inner.exportAll(...args); }

  list(...args) { return this.#inner.list(...args); }

  replaceAll(snapshot) { return this.#inner.replaceAll(snapshot); }

  async update(task, expectedRevision, event) {
    const result = await this.#inner.update(task, expectedRevision, event);
    this.#calls += 1;
    if (this.#calls === 1) throw new Error('写入后失败');
    return result;
  }
}

test('listByParent 按 id 升序，标签与模板按 id 升序', async () => {
  const parent = createTask({ title: '父任务' }, NOW, 'p');
  const later = { ...createTask({ title: '后建' }, NOW, 'z'), parentId: 'p' };
  const earlier = { ...createTask({ title: '先建' }, NOW, 'a'), parentId: 'p' };
  const tasks = new InMemoryTaskRepository([parent, later, earlier]);
  assert.deepEqual((await tasks.listByParent('p')).map((task) => task.id), ['a', 'z']);

  const tags = new InMemoryTagRepository([
    { id: 'z', name: '后', createdAt: NOW, updatedAt: NOW },
    { id: 'a', name: '先', createdAt: NOW, updatedAt: NOW },
  ]);
  assert.deepEqual((await tags.list()).map((tag) => tag.id), ['a', 'z']);

  const templates = new InMemoryRecurringTemplateRepository([
    TEMPLATE('z', '后'),
    TEMPLATE('a', '先'),
  ]);
  assert.deepEqual((await templates.list()).map((item) => item.id), ['a', 'z']);
});

test('重复标签名与重复模板抛 ConstraintError', async () => {
  const tags = new InMemoryTagRepository([{ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW }]);
  await assert.rejects(
    () => tags.create({ id: 't2', name: '客户', createdAt: NOW, updatedAt: NOW }),
    (error) => error.name === 'ConstraintError',
  );

  const templates = new InMemoryRecurringTemplateRepository([TEMPLATE('r1', '周报')]);
  await assert.rejects(
    () => templates.createWithTask(
      TEMPLATE('r1', '周报'),
      createTask({ title: '周报' }, NOW, 'x'),
      { id: 'e1', taskId: 'x', type: 'CREATE', occurredAt: NOW, detail: null },
    ),
    (error) => error.name === 'ConstraintError',
  );
});

test('未绑定任务仓储时 deleteAndDetach 使用自带任务表', async () => {
  const tags = new InMemoryTagRepository(
    [{ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW }],
    { tasks: [createTask({ title: '客户', tagIds: ['tag1'] }, NOW, 't1')] },
  );
  await tags.deleteAndDetach('tag1', {
    updatedAt: NOW,
    createEvent: (task) => ({ id: `d-${task.id}`, taskId: task.id, type: 'EDIT', occurredAt: NOW, detail: null }),
  });
  assert.deepEqual((await tags.getTask('t1')).tagIds, []);
  assert.equal(await tags.get('tag1'), undefined);
});

test('InMemoryResourceRepository 保持 metadata、排序和副本形状', async () => {
  const repository = new InMemoryResourceRepository();
  await repository.create({
    id: 'r1', type: 'snippet', title: 'A', note: '', url: null, fileName: null,
    mimeType: null, size: null, content: 'a', storageMode: 'copy', revision: 0,
    createdAt: NOW, updatedAt: '2026-12-03T08:00:00.000Z', blob: new Blob(['a']),
    copyIncluded: false,
  });
  const metadata = await repository.get('r1');
  assert.equal(metadata.blob, null);
  assert.equal(metadata.copyIncluded, false);
  const withBlob = await repository.get('r1', { includeBlob: true });
  assert.ok(withBlob.blob instanceof Blob);
});

test('绑定任务仓储时 update 写入后抛错会通过 replaceAll 回滚任务与事件', async () => {
  const inner = new InMemoryTaskRepository([
    createTask({ title: '客户一', tagIds: ['tag1'] }, NOW, 't1'),
    createTask({ title: '客户二', tagIds: ['tag1'] }, NOW, 't2'),
  ]);
  const tasks = new ThrowingUpdateTaskRepository(inner);
  const tags = new InMemoryTagRepository(
    [{ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW }],
    { taskRepository: tasks },
  );
  const before = await inner.exportAll();

  await assert.rejects(
    () => tags.deleteAndDetach('tag1', { updatedAt: NOW, createEvent: EVENT }),
    /写入后失败/,
  );

  assert.deepEqual(await inner.exportAll(), before);
  assert.deepEqual((await inner.get('t1')).tagIds, ['tag1']);
  assert.deepEqual((await inner.get('t1')).revision, 0);
  assert.ok(await tags.get('tag1'));
});

test('绑定任务仓储时 failNextDeleteAndDetach 同样注入失败并回滚', async () => {
  const tasks = new InMemoryTaskRepository([
    createTask({ title: '客户一', tagIds: ['tag1'] }, NOW, 't1'),
    createTask({ title: '客户二', tagIds: ['tag1'] }, NOW, 't2'),
  ]);
  const tags = new InMemoryTagRepository(
    [{ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW }],
    { taskRepository: tasks },
  );
  const before = await tasks.exportAll();
  let partial = null;
  tags.failNextDeleteAndDetach(new Error('事务失败'), (state) => { partial = state; });

  await assert.rejects(
    () => tags.deleteAndDetach('tag1', { updatedAt: NOW, createEvent: EVENT }),
    /事务失败/,
  );

  assert.ok(partial !== null);
  assert.deepEqual(partial.tasks.find((task) => task.id === 't1').tagIds, []);
  assert.equal(partial.tasks.find((task) => task.id === 't1').revision, 1);
  assert.equal(partial.events.length, 1);
  assert.deepEqual(await tasks.exportAll(), before);
  assert.ok(await tags.get('tag1'));
});

test('InMemoryResourceRepository 校验资料形状并在 revision 冲突时保留原记录', async () => {
  const repository = new InMemoryResourceRepository({ taskRepository: null });

  await assert.rejects(
    () => repository.create(RESOURCE({ title: '' })),
    (error) => error.name === 'ValidationError',
  );

  await repository.create(RESOURCE());
  await assert.rejects(
    () => repository.update(RESOURCE({ title: 'B', revision: 1 }), 1),
    (error) => error.name === 'ConflictError',
  );
  assert.equal((await repository.get('r1')).title, 'A');

  const updated = await repository.update(RESOURCE({ title: 'B', revision: 1 }), 0);
  assert.equal(updated.title, 'B');
  assert.equal((await repository.get('r1')).revision, 1);
});

test('attachTask 校验任务与资料并保持 position 顺序，detachTask 解除关联', async () => {
  const tasks = new InMemoryTaskRepository([
    createTask({ title: '任务一' }, NOW, 't1'),
    createTask({ title: '任务二' }, NOW, 't2'),
  ]);
  const repository = new InMemoryResourceRepository({ taskRepository: tasks });
  await repository.create(RESOURCE({ id: 'r1' }));
  await repository.create(RESOURCE({ id: 'r2' }));

  await assert.rejects(() => repository.attachTask('', 'r1'), (error) => error.name === 'ValidationError');
  await assert.rejects(() => repository.attachTask('missing', 'r1'), (error) => error.name === 'ValidationError');
  await assert.rejects(() => repository.attachTask('t1', 'missing'), (error) => error.name === 'ValidationError');

  await repository.attachTask('t1', 'r2');
  await repository.attachTask('t1', 'r1');
  await repository.attachTask('t2', 'r1');
  assert.deepEqual((await repository.listForTask('t1')).map((resource) => resource.id), ['r2', 'r1']);
  assert.deepEqual((await repository.listForTask('t2')).map((resource) => resource.id), ['r1']);
  assert.deepEqual(await repository.listTaskIds('r1'), ['t2', 't1']);

  await repository.detachTask('t1', 'r2');
  assert.deepEqual((await repository.listForTask('t1')).map((resource) => resource.id), ['r1']);
});

test('资源列表支持 type、text 与 unattachedOnly 过滤', async () => {
  const tasks = new InMemoryTaskRepository([createTask({ title: '任务' }, NOW, 't1')]);
  const repository = new InMemoryResourceRepository({ taskRepository: tasks });
  await repository.create(RESOURCE({ id: 'r1' }));
  await repository.create(RESOURCE({
    id: 'r2', type: 'url', title: '乙', content: null,
    url: 'https://example.com/beta', updatedAt: '2026-12-03T08:00:01.000Z',
  }));
  await repository.create(RESOURCE({
    id: 'r3', title: '丙', content: 'gamma', updatedAt: '2026-12-03T08:00:02.000Z',
  }));
  await repository.attachTask('t1', 'r1');

  assert.deepEqual((await repository.list({ type: 'snippet' })).map((item) => item.id), ['r3', 'r1']);
  assert.deepEqual((await repository.list({ text: 'beta' })).map((item) => item.id), ['r2']);
  assert.deepEqual((await repository.list({ unattachedOnly: true })).map((item) => item.id), ['r3', 'r2']);
});

test('删除资料会清理任务关联', async () => {
  const tasks = new InMemoryTaskRepository([createTask({ title: '任务' }, NOW, 't1')]);
  const repository = new InMemoryResourceRepository({ taskRepository: tasks });
  await repository.create(RESOURCE());
  await repository.attachTask('t1', 'r1');

  await repository.delete('r1');

  assert.equal(await repository.get('r1'), undefined);
  assert.deepEqual(await repository.listForTask('t1'), []);
  assert.deepEqual(await repository.listTaskIds('r1'), []);
});

test('资源 exportAll 与 replaceAll 往返保持资料与关联，并校验关联引用', async () => {
  const source = new InMemoryResourceRepository({ taskRepository: null });
  await source.create(RESOURCE({ id: 'r1' }));
  await source.create(RESOURCE({
    id: 'r2', type: 'url', title: '链接', content: null, url: 'https://example.com',
  }));
  await source.attachTask('t1', 'r2');
  await source.attachTask('t1', 'r1');
  const snapshot = await source.exportAll();

  const target = new InMemoryResourceRepository({ taskRepository: null });
  await target.replaceAll(snapshot);
  assert.deepEqual(await target.exportAll(), snapshot);
  assert.deepEqual((await target.listForTask('t1')).map((item) => item.id), ['r2', 'r1']);

  await assert.rejects(
    () => target.replaceAll({ resources: [], taskResources: [{ taskId: 't1', resourceId: 'missing' }] }),
    (error) => error.name === 'ValidationError',
  );
  await assert.rejects(
    () => target.replaceAll({
      resources: [RESOURCE({ id: 'r1' })],
      taskResources: [
        { taskId: 't1', resourceId: 'r1' },
        { taskId: 't1', resourceId: 'r1' },
      ],
    }),
    (error) => error.name === 'ValidationError',
  );
});
