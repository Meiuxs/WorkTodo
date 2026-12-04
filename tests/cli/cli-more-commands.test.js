import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { createCliContext } from '../../cli/context.js';
import { addLocalDays, toLocalDate } from '../../src/domain/dates.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');

async function makeDataDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-more-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// 以真实进程调用 CLI，覆盖参数解析、退出码与跨进程 SQLite 读写。
function run(dataDir, args) {
  const result = spawnSync(
    process.execPath,
    ['cli/main.js', ...args, '--json', '--data-dir', dataDir],
    { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 },
  );
  return {
    code: result.status,
    stdout: result.stdout,
    stderr: result.stderr,
    json: () => JSON.parse(result.stdout),
    error: () => JSON.parse(result.stderr).error,
  };
}

function add(dataDir, title, date = 'today') {
  const result = run(dataDir, ['add', title, '--date', date]);
  assert.equal(result.code, 0, result.stderr);
  return result.json().task;
}

test('edit 修改标题与日期，并以 --expect-revision 检出冲突', async (t) => {
  const dataDir = await makeDataDir(t);
  const created = add(dataDir, '旧标题');
  const prefix = created.id.slice(0, 8);
  const tomorrow = addLocalDays(toLocalDate(new Date()), 1);

  const edited = run(dataDir, ['edit', prefix, '--title', '新标题', '--date', 'tomorrow']);
  assert.equal(edited.code, 0, edited.stderr);
  assert.equal(edited.json().task.title, '新标题');
  assert.equal(edited.json().task.scheduledDate, tomorrow);

  const shown = run(dataDir, ['show', prefix]);
  assert.equal(shown.code, 0, shown.stderr);
  assert.equal(shown.json().task.title, '新标题');
  assert.equal(shown.json().task.scheduledDate, tomorrow);

  // edit 后 revision 已为 1，再用 0 期望版本必须冲突退出 4。
  const conflict = run(dataDir, ['edit', prefix, '--title', '再次修改', '--expect-revision', '0']);
  assert.equal(conflict.code, 4);
  assert.equal(conflict.error().name, 'ConflictError');

  const inbox = run(dataDir, ['edit', prefix, '--date', 'inbox']);
  assert.equal(inbox.code, 0, inbox.stderr);
  assert.equal(inbox.json().task.scheduledDate, null);
});

test('edit 按名称或 ID 解析分类与标签，并校验 starred 取值', async (t) => {
  const dataDir = await makeDataDir(t);
  const created = add(dataDir, '归档任务');
  const prefix = created.id.slice(0, 8);

  const context = await createCliContext({ dataDir });
  let category;
  let tag;
  try {
    category = await context.taskService.createCategory('工作');
    tag = await context.tagService.create('紧急');
  } finally {
    context.close();
  }

  const edited = run(dataDir, [
    'edit', prefix, '--priority', 'high', '--starred', 'true',
    '--category', '工作', '--tags', '紧急',
  ]);
  assert.equal(edited.code, 0, edited.stderr);
  const task = edited.json().task;
  assert.equal(task.priority, 'high');
  assert.equal(task.starred, true);
  assert.equal(task.categoryId, category.id);
  assert.deepEqual(task.tagIds, [tag.id]);

  const byId = run(dataDir, ['edit', prefix, '--category', category.id, '--tags', tag.id]);
  assert.equal(byId.code, 0, byId.stderr);

  const badStarred = run(dataDir, ['edit', prefix, '--starred', 'yes']);
  assert.equal(badStarred.code, 2);
  assert.equal(badStarred.error().name, 'UsageError');
  assert.match(badStarred.error().message, /starred/);

  const badCategory = run(dataDir, ['edit', prefix, '--category', '不存在']);
  assert.equal(badCategory.code, 2);
  assert.equal(badCategory.error().name, 'UsageError');
  assert.match(badCategory.error().message, /找不到分类/);

  const badTag = run(dataDir, ['edit', prefix, '--tags', '不存在']);
  assert.equal(badTag.code, 2);
  assert.equal(badTag.error().name, 'UsageError');
  assert.match(badTag.error().message, /找不到标签/);
});

test('restore 默认拒绝含已完成子任务的父任务，--force 级联恢复', async (t) => {
  const dataDir = await makeDataDir(t);
  const context = await createCliContext({ dataDir });
  let parent;
  try {
    ({ task: parent } = await context.taskService.create({
      title: '上线', scheduledDate: toLocalDate(new Date()),
    }));
    await context.subtaskService.createSubtask(parent.id, { title: '回归' });
  } finally {
    context.close();
  }

  const prefix = parent.id.slice(0, 8);
  const completed = run(dataDir, ['done', prefix, '--force']);
  assert.equal(completed.code, 0, completed.stderr);
  assert.equal(completed.json().task.lifecycle, 'completed');

  const refused = run(dataDir, ['restore', prefix]);
  assert.notEqual(refused.code, 0);
  assert.match(refused.error().message, /--force/);

  const restored = run(dataDir, ['restore', prefix, '--force']);
  assert.equal(restored.code, 0, restored.stderr);
  assert.equal(restored.json().task.lifecycle, 'todo');
  assert.equal(restored.json().restoredChildren.length, 1);
});

test('trash 后 untrash 恢复，untrash 会转发 expectedRevision', async (t) => {
  const dataDir = await makeDataDir(t);
  const created = add(dataDir, '回收任务');
  const prefix = created.id.slice(0, 8);

  const trashed = run(dataDir, ['trash', prefix]);
  assert.equal(trashed.code, 0, trashed.stderr);
  assert.equal(typeof trashed.json().task.trashedAt, 'string');

  const stale = run(dataDir, ['untrash', prefix, '--expect-revision', '0']);
  assert.equal(stale.code, 4);
  assert.equal(stale.error().name, 'ConflictError');

  const untrashed = run(dataDir, ['untrash', prefix]);
  assert.equal(untrashed.code, 0, untrashed.stderr);
  assert.equal(untrashed.json().task.trashedAt, null);
  assert.equal(untrashed.json().task.lifecycle, 'todo');

  const shown = run(dataDir, ['show', prefix]);
  assert.equal(shown.json().task.trashedAt, null);
});

test('cancel 取消任务并记录 cancelledAt，重复取消被拒绝', async (t) => {
  const dataDir = await makeDataDir(t);
  const created = add(dataDir, '取消任务');
  const prefix = created.id.slice(0, 8);

  const cancelled = run(dataDir, ['cancel', prefix]);
  assert.equal(cancelled.code, 0, cancelled.stderr);
  assert.equal(cancelled.json().task.lifecycle, 'cancelled');
  assert.equal(typeof cancelled.json().task.cancelledAt, 'string');

  const shown = run(dataDir, ['show', prefix]);
  assert.equal(shown.json().task.lifecycle, 'cancelled');

  const again = run(dataDir, ['cancel', prefix]);
  assert.equal(again.code, 3);
  assert.equal(again.error().name, 'TransitionError');
});

test('search 命中标题并排除回收站任务，缺少关键词退出 2', async (t) => {
  const dataDir = await makeDataDir(t);
  add(dataDir, '写季度总结');
  add(dataDir, '季度聚餐');
  add(dataDir, '无关任务');

  const hit = run(dataDir, ['search', '季度']);
  assert.equal(hit.code, 0, hit.stderr);
  assert.deepEqual(hit.json().map((task) => task.title).sort(), ['写季度总结', '季度聚餐']);

  const trashed = run(dataDir, ['list', 'all']).json().find((task) => task.title === '季度聚餐');
  assert.equal(run(dataDir, ['trash', trashed.id]).code, 0);
  const stillHit = run(dataDir, ['search', '季度']);
  assert.deepEqual(stillHit.json().map((task) => task.title), ['写季度总结']);

  // 多个位置参数按空格拼接为完整关键词。
  add(dataDir, '年度 复盘');
  const joined = run(dataDir, ['search', '年度', '复盘']);
  assert.deepEqual(joined.json().map((task) => task.title), ['年度 复盘']);

  const missing = run(dataDir, ['search']);
  assert.equal(missing.code, 2);
  assert.equal(missing.error().name, 'UsageError');
  assert.match(missing.error().message, /需要关键词/);
});
