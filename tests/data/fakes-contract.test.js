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
