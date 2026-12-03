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
    assert.deepEqual((await tasks.search('报价')).map((item) => item.id), ['s1']);

    const category = await tasks.createCategory({ id: 'c1', name: '销售' });
    await tasks.updateCategory({ ...category, name: '销售二部' });
    assert.equal((await tasks.getCategory('c1')).name, '销售二部');

    const moved = await tasks.deleteCategoryAndMoveTasks('c1', null, {
      updatedAt: NOW,
      createEvent: (item) => ({ id: `m-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: { fromCategoryId: 'c1', toCategoryId: null } }),
    });
    assert.equal(moved.length, 0);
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
}
