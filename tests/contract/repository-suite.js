import assert from 'node:assert/strict';
import test from 'node:test';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';

// 每个用例单独建实现；实现可返回 dispose，用于关闭服务器、删除临时目录。
async function withRepositories(createRepositories, body) {
  const repositories = await createRepositories();
  try {
    await body(repositories);
  } finally {
    await repositories.dispose?.();
  }
}

export function registerRepositoryContract({ label, createRepositories }) {
  test(`${label}：任务创建、读取、更新与 revision 冲突`, () => withRepositories(createRepositories, async ({ tasks }) => {
    const task = createTask({ title: '报价' }, NOW, 't1');
    await tasks.create(task, { id: 'e1', taskId: 't1', type: 'CREATE', occurredAt: NOW, detail: null });
    assert.equal((await tasks.get('t1')).title, '报价');
    const updated = await tasks.update(
      { ...task, title: '改名' },
      0,
      { id: 'e-update', taskId: 't1', type: 'EDIT', occurredAt: NOW, detail: null },
    );
    assert.equal(updated.revision, 1);
    const persisted = await tasks.get('t1');
    assert.equal(persisted.title, '改名');
    assert.equal(persisted.revision, 1);
    await assert.rejects(
      () => tasks.update({ ...task, title: '改名' }, 99, { id: 'e2', taskId: 't1', type: 'EDIT', occurredAt: NOW, detail: null }),
      (error) => error.name === 'ConflictError',
    );
  }));

  test(`${label}：排序与空值`, () => withRepositories(createRepositories, async ({ tasks }) => {
    const parent = createTask({ title: '父' }, NOW, 'p');
    const z = { ...createTask({ title: '后' }, NOW, 'z'), parentId: 'p' };
    const a = { ...createTask({ title: '先' }, NOW, 'a'), parentId: 'p' };
    for (const [task, eventId] of [[parent, 'ep'], [z, 'ez'], [a, 'ea']]) {
      await tasks.create(task, { id: eventId, taskId: task.id, type: 'CREATE', occurredAt: NOW, detail: null });
    }
    assert.deepEqual((await tasks.listByParent('p')).map((task) => task.id), ['a', 'z']);
    assert.equal(await tasks.get('missing'), undefined);
    assert.deepEqual(await tasks.getMany(['z', 'missing', 'a']), [
      (await tasks.get('z')), (await tasks.get('a')),
    ]);
  }));

  test(`${label}：搜索、唯一约束与分类迁移`, () => withRepositories(createRepositories, async ({ tasks }) => {
    const task = createTask({ title: '客户报价' }, NOW, 's1');
    await tasks.create(task, { id: 'es1', taskId: 's1', type: 'CREATE', occurredAt: NOW, detail: null });

    const category = await tasks.createCategory({ id: 'c1', name: '销售' });
    await tasks.updateCategory({ ...category, name: '销售二部' });
    assert.equal((await tasks.getCategory('c1')).name, '销售二部');

    const categorized = { ...createTask({ title: '无关任务' }, NOW, 'cat1'), categoryId: 'c1' };
    await tasks.create(categorized, { id: 'ecat1', taskId: 'cat1', type: 'CREATE', occurredAt: NOW, detail: null });

    assert.deepEqual((await tasks.search('报价')).map((item) => item.id), ['s1']);

    const moved = await tasks.deleteCategoryAndMoveTasks('c1', null, {
      updatedAt: NOW,
      createEvent: (item) => ({ id: `m-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: { fromCategoryId: 'c1', toCategoryId: null } }),
    });
    assert.equal(moved.length, 1);
    assert.equal(moved[0].task.categoryId, null);
    assert.equal(moved[0].task.revision, 1);
    const migrated = await tasks.get('cat1');
    assert.equal(migrated.categoryId, null);
    assert.equal(migrated.revision, 1);
    assert.equal(await tasks.getCategory('c1'), undefined);

    const occurrence = createTask({
      title: '重复',
      seriesId: 'series-1',
      occurrenceKey: 'series-1:2026-12-03',
    }, NOW, 'occ1');
    const first = await tasks.createIfOccurrenceAbsent(occurrence, {
      id: 'eocc1', taskId: 'occ1', type: 'CREATE', occurredAt: NOW, detail: null,
    });
    const second = await tasks.createIfOccurrenceAbsent({ ...occurrence, id: 'occ2' }, {
      id: 'eocc2', taskId: 'occ2', type: 'CREATE', occurredAt: NOW, detail: null,
    });
    assert.equal(first.created, true);
    assert.equal(second.created, false);
    assert.equal(second.task.id, 'occ1');
  }));

  test(`${label}：标签删除会移除任务标签并递增 revision`, () => withRepositories(createRepositories, async ({ tasks, tags }) => {
    const task = createTask({ title: '客户', tagIds: ['tag1'] }, NOW, 't1');
    await tasks.create(task, { id: 'e1', taskId: 't1', type: 'CREATE', occurredAt: NOW, detail: null });
    await tags.create({ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW });
    await tags.deleteAndDetach('tag1', {
      updatedAt: NOW,
      createEvent: (item) => ({ id: `d-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: { removedTagId: 'tag1' } }),
    });
    const updated = await tasks.get('t1');
    assert.deepEqual(updated.tagIds, []);
    assert.equal(updated.revision, 1);
  }));

  test(`${label}：批量资料计数按任务聚合`, () => withRepositories(createRepositories, async ({ tasks, resources }) => {
    const makeTask = (id) => createTask({ title: id }, NOW, id);
    const createEvent = (task) => ({
      id: `e-${task.id}`, taskId: task.id, type: 'CREATE', occurredAt: NOW, detail: null,
    });
    const urlResource = (id) => ({
      id, type: 'url', title: id, note: '', url: 'https://example.com/', fileName: null,
      mimeType: null, size: null, content: null, storageMode: null, revision: 0,
      createdAt: NOW, updatedAt: NOW, blob: null, copyIncluded: null,
    });
    const taskA = makeTask('count-a');
    const taskB = makeTask('count-b');
    const taskC = makeTask('count-c');
    for (const task of [taskA, taskB, taskC]) await tasks.create(task, createEvent(task));
    const first = await resources.create(urlResource('count-r1'));
    const second = await resources.create(urlResource('count-r2'));
    await resources.attachTask(taskA.id, first.id);
    await resources.attachTask(taskA.id, second.id);
    await resources.attachTask(taskB.id, first.id);
    assert.deepEqual(await resources.countsForTasks(), {
      [taskA.id]: 2,
      [taskB.id]: 1,
    });
  }));

  test(`${label}：资料列表按关联筛选并可附带任务编号`, () => withRepositories(createRepositories, async ({ tasks, resources }) => {
    const makeTask = (id) => createTask({ title: id }, NOW, id);
    const createEvent = (task) => ({
      id: `e-${task.id}`, taskId: task.id, type: 'CREATE', occurredAt: NOW, detail: null,
    });
    const urlResource = (id) => ({
      id, type: 'url', title: id, note: '', url: 'https://example.com/', fileName: null,
      mimeType: null, size: null, content: null, storageMode: null, revision: 0,
      createdAt: NOW, updatedAt: NOW, blob: null, copyIncluded: null,
    });
    const taskA = makeTask('filter-a');
    const taskB = makeTask('filter-b');
    for (const task of [taskA, taskB]) await tasks.create(task, createEvent(task));
    const first = await resources.create(urlResource('filter-r1'));
    const second = await resources.create(urlResource('filter-r2'));
    const third = await resources.create(urlResource('filter-r3'));
    await resources.attachTask(taskA.id, first.id);
    await resources.attachTask(taskB.id, first.id);
    await resources.attachTask(taskB.id, second.id);

    const attached = await resources.list({ attachedOnly: true, includeTaskIds: true });
    assert.deepEqual(attached.map((item) => item.id).sort(), [first.id, second.id]);
    const byId = new Map(attached.map((item) => [item.id, item]));
    assert.deepEqual(byId.get(first.id).taskIds, [taskA.id, taskB.id]);
    assert.deepEqual(byId.get(second.id).taskIds, [taskB.id]);

    const unattached = await resources.list({ unattachedOnly: true, includeTaskIds: true });
    assert.deepEqual(unattached.map((item) => item.id), [third.id]);
    assert.deepEqual(unattached[0].taskIds, []);

    // 不请求 taskIds 时保持原有返回结构，避免调用方误以为字段一定存在。
    const plain = await resources.list();
    assert.equal(Object.hasOwn(plain[0], 'taskIds'), false);
  }));
}
