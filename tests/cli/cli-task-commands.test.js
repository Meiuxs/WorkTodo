import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createCliContext } from '../../cli/context.js';
import { runCli } from '../../cli/main.js';
import { createServerApp } from '../../server/app.js';
import { createHttpRepositories } from '../../src/data/http-repository.js';
import { addLocalDays, toLocalDate } from '../../src/domain/dates.js';
import { createTask } from '../../src/domain/task.js';
import { createTaskEvent } from '../../src/domain/task-event.js';

function capture() {
  const out = { stdout: '', stderr: '' };
  return {
    out,
    io: {
      stdout: { write: (value) => { out.stdout += value; } },
      stderr: { write: (value) => { out.stderr += value; } },
    },
  };
}

async function makeDataDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-task-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

// 统一以 --json 调用，解析 stdout 即拿到命令返回值；测试关注退出码与数据结构。
async function runJson(dataDir, args) {
  const { out, io } = capture();
  const code = await runCli([...args, '--json', '--data-dir', dataDir], io);
  return { code, stdout: out.stdout, stderr: out.stderr };
}

async function createTaskWithId(context, id, title, scheduledDate = '2026-12-03') {
  const now = '2026-12-03T07:00:00.000Z';
  const task = createTask({ title, scheduledDate }, now, id);
  await context.repositories.tasks.create(task, createTaskEvent({
    id: `event-${id}`,
    taskId: id,
    type: 'CREATE',
    occurredAt: now,
    detail: null,
  }));
}

test('add/list/done 操作同一 SQLite 数据', async (t) => {
  const dataDir = await makeDataDir(t);
  const { out, io } = capture();
  assert.equal(await runCli(['add', '写周报', '--date', 'today', '--json', '--data-dir', dataDir], io), 0);
  const created = JSON.parse(out.stdout);
  assert.equal(created.task.title, '写周报');

  out.stdout = '';
  assert.equal(await runCli(['list', 'today', '--json', '--data-dir', dataDir], io), 0);
  assert.equal(JSON.parse(out.stdout).length, 1);

  out.stdout = '';
  assert.equal(await runCli(['done', created.task.id.slice(0, 8), '--json', '--data-dir', dataDir], io), 0);
  assert.equal(JSON.parse(out.stdout).task.lifecycle, 'completed');
});

test('add 支持 today、tomorrow、inbox、显式日期与时间字段', async (t) => {
  const dataDir = await makeDataDir(t);
  const today = toLocalDate(new Date());

  const defaulted = await runJson(dataDir, ['add', '默认今日']);
  assert.equal(defaulted.code, 0);
  assert.equal(JSON.parse(defaulted.stdout).task.scheduledDate, today);

  const todayTask = await runJson(dataDir, ['add', '今日任务', '--date', 'today']);
  assert.equal(todayTask.code, 0);
  assert.equal(JSON.parse(todayTask.stdout).task.scheduledDate, today);

  const tomorrowTask = await runJson(dataDir, ['add', '明日任务', '--date', 'tomorrow']);
  assert.equal(tomorrowTask.code, 0);
  assert.equal(JSON.parse(tomorrowTask.stdout).task.scheduledDate, addLocalDays(today, 1));

  const inboxTask = await runJson(dataDir, ['add', '收件箱任务', '--date', 'inbox']);
  assert.equal(inboxTask.code, 0);
  assert.equal(JSON.parse(inboxTask.stdout).task.scheduledDate, null);

  const explicit = await runJson(dataDir, ['add', '指定日期', '--date', '2026-12-20']);
  assert.equal(explicit.code, 0);
  assert.equal(JSON.parse(explicit.stdout).task.scheduledDate, '2026-12-20');

  const timed = await runJson(dataDir, ['add', '带时间', '--date', 'today', '--time', '09:00', '--due-time', '10:30']);
  assert.equal(timed.code, 0);
  const timedTask = JSON.parse(timed.stdout).task;
  assert.equal(timedTask.startTime, '09:00');
  assert.equal(timedTask.dueTime, '10:30');

  const shown = await runJson(dataDir, ['show', timedTask.id.slice(0, 8)]);
  assert.equal(shown.code, 0);
  assert.equal(JSON.parse(shown.stdout).task.startTime, '09:00');
  assert.equal(JSON.parse(shown.stdout).task.dueTime, '10:30');

  const invalidTime = await runJson(dataDir, ['add', '只有开始', '--date', 'today', '--time', '09:00']);
  assert.equal(invalidTime.code, 3);
});

test('add 缺少标题时以用法错误退出 2', async (t) => {
  const dataDir = await makeDataDir(t);
  const { code, stdout, stderr } = await runJson(dataDir, ['add']);
  assert.equal(code, 2);
  assert.equal(stdout, '');
  const payload = JSON.parse(stderr);
  assert.equal(payload.error.name, 'UsageError');
  assert.match(payload.error.message, /需要任务标题/);
});

test('list 支持 today/inbox/week/completed/trash/all 并以 8 位 ID 摘要输出', async (t) => {
  const dataDir = await makeDataDir(t);
  const today = toLocalDate(new Date());

  const added = async (title, date) => {
    const result = await runJson(dataDir, ['add', title, '--date', date]);
    assert.equal(result.code, 0, result.stderr);
    return JSON.parse(result.stdout).task;
  };

  await added('今日任务', 'today');
  await added('收件箱任务', 'inbox');
  const completedTask = await added('已完成任务', 'today');
  const trashedTask = await added('回收站任务', 'today');
  await added('明日任务', 'tomorrow');

  await runJson(dataDir, ['done', completedTask.id.slice(0, 8)]);
  await runJson(dataDir, ['trash', trashedTask.id.slice(0, 8)]);

  const scopes = ['today', 'inbox', 'week', 'completed', 'trash', 'all'];
  for (const scope of scopes) {
    const result = await runJson(dataDir, ['list', scope]);
    assert.equal(result.code, 0, `list ${scope}: ${result.stderr}`);
    const tasks = JSON.parse(result.stdout);
    assert.ok(Array.isArray(tasks), `list ${scope} 应返回数组`);
    for (const task of tasks) {
      assert.equal(task.id.length, 8, `list ${scope} 的 ID 应为 8 位`);
      assert.equal(typeof task.title, 'string');
      assert.equal(typeof task.lifecycle, 'string');
    }
  }

  const todayTitles = JSON.parse((await runJson(dataDir, ['list', 'today'])).stdout).map((task) => task.title);
  assert.deepEqual(todayTitles, ['今日任务']);

  const inboxTitles = JSON.parse((await runJson(dataDir, ['list', 'inbox'])).stdout).map((task) => task.title);
  assert.deepEqual(inboxTitles, ['收件箱任务']);

  const weekTitles = JSON.parse((await runJson(dataDir, ['list', 'week'])).stdout).map((task) => task.title);
  assert.ok(weekTitles.includes('今日任务'));
  assert.ok(weekTitles.includes('已完成任务'));

  const completedTitles = JSON.parse((await runJson(dataDir, ['list', 'completed'])).stdout).map((task) => task.title);
  assert.deepEqual(completedTitles, ['已完成任务']);

  const trashTitles = JSON.parse((await runJson(dataDir, ['list', 'trash'])).stdout).map((task) => task.title);
  assert.deepEqual(trashTitles, ['回收站任务']);

  const allTitles = JSON.parse((await runJson(dataDir, ['list', 'all'])).stdout).map((task) => task.title);
  assert.deepEqual(
    [...new Set(allTitles)].sort(),
    [...new Set(['今日任务', '收件箱任务', '已完成任务', '明日任务'])].sort(),
  );

  const unknown = await runJson(dataDir, ['list', 'month']);
  assert.equal(unknown.code, 2);
  assert.equal(unknown.stdout, '');
  assert.equal(JSON.parse(unknown.stderr).error.name, 'UsageError');
  assert.match(JSON.parse(unknown.stderr).error.message, /未知列表/);
});

test('list 非 JSON 模式输出格式化 JSON 数组', async (t) => {
  const dataDir = await makeDataDir(t);
  await runJson(dataDir, ['add', '收件箱任务', '--date', 'inbox']);

  const { out, io } = capture();
  assert.equal(await runCli(['list', 'inbox', '--data-dir', dataDir], io), 0);
  const parsed = JSON.parse(out.stdout);
  assert.ok(Array.isArray(parsed));
  assert.equal(parsed.length, 1);
  assert.match(out.stdout, /\n  \{/);
});

test('show 按完整 ID 或唯一前缀解析，并拒绝过短、歧义、大小写不符与不存在的 ID', async (t) => {
  const dataDir = await makeDataDir(t);
  const context = await createCliContext({ dataDir });
  try {
    await createTaskWithId(context, 'Abcd0000-aaaa-4aaa-8aaa-000000000001', '前缀一');
    await createTaskWithId(context, 'Abcd1111-bbbb-4bbb-8bbb-000000000002', '前缀二');
  } finally {
    context.close();
  }

  const full = await runJson(dataDir, ['show', 'Abcd0000-aaaa-4aaa-8aaa-000000000001']);
  assert.equal(full.code, 0);
  assert.equal(JSON.parse(full.stdout).task.title, '前缀一');

  const prefixed = await runJson(dataDir, ['show', 'Abcd0000']);
  assert.equal(prefixed.code, 0);
  assert.equal(JSON.parse(prefixed.stdout).task.title, '前缀一');

  const ambiguous = await runJson(dataDir, ['show', 'Abcd']);
  assert.equal(ambiguous.code, 2);
  assert.equal(ambiguous.stdout, '');
  assert.match(JSON.parse(ambiguous.stderr).error.message, /不唯一/);

  const caseMismatch = await runJson(dataDir, ['show', 'abcd']);
  assert.equal(caseMismatch.code, 2);
  assert.match(JSON.parse(caseMismatch.stderr).error.message, /找不到任务/);

  const tooShort = await runJson(dataDir, ['show', 'Abc']);
  assert.equal(tooShort.code, 2);
  assert.match(JSON.parse(tooShort.stderr).error.message, /至少需要 4 位/);

  const missing = await runJson(dataDir, ['show']);
  assert.equal(missing.code, 2);
  assert.match(JSON.parse(missing.stderr).error.message, /至少需要 4 位/);

  const notFound = await runJson(dataDir, ['show', 'deadbeef']);
  assert.equal(notFound.code, 2);
  assert.match(JSON.parse(notFound.stderr).error.message, /找不到任务/);
});

test('done 完成待办任务并拒绝重复完成、回收站任务、revision 冲突', async (t) => {
  const dataDir = await makeDataDir(t);

  const created = JSON.parse((await runJson(dataDir, ['add', '完成任务', '--date', 'today'])).stdout).task;
  const done = await runJson(dataDir, ['done', created.id.slice(0, 8)]);
  assert.equal(done.code, 0);
  const completed = JSON.parse(done.stdout).task;
  assert.equal(completed.lifecycle, 'completed');
  assert.equal(completed.revision, 1);

  const again = await runJson(dataDir, ['done', created.id.slice(0, 8)]);
  assert.equal(again.code, 3);
  assert.equal(JSON.parse(again.stderr).error.name, 'TransitionError');

  const conflict = JSON.parse((await runJson(dataDir, ['add', '冲突任务', '--date', 'today'])).stdout).task;
  const mismatch = await runJson(dataDir, ['done', conflict.id.slice(0, 8), '--expect-revision', '5']);
  assert.equal(mismatch.code, 4);
  assert.equal(JSON.parse(mismatch.stderr).error.name, 'ConflictError');

  const trashed = JSON.parse((await runJson(dataDir, ['add', '已删任务', '--date', 'today'])).stdout).task;
  await runJson(dataDir, ['trash', trashed.id.slice(0, 8)]);
  const doneTrashed = await runJson(dataDir, ['done', trashed.id.slice(0, 8)]);
  assert.equal(doneTrashed.code, 3);
  assert.equal(JSON.parse(doneTrashed.stderr).error.name, 'TransitionError');
});

test('非法 --expect-revision 在 done/start/postpone/trash 均退出 3 且不修改任务', async (t) => {
  const dataDir = await makeDataDir(t);
  const today = toLocalDate(new Date());
  const tomorrow = addLocalDays(today, 1);
  const created = JSON.parse((await runJson(dataDir, ['add', '校验任务', '--date', 'today'])).stdout).task;
  const prefix = created.id.slice(0, 8);

  const cases = [
    ['done', prefix, '--expect-revision=abc'],
    ['done', prefix, '--expect-revision=-1'],
    ['start', prefix, '--expect-revision=abc'],
    ['start', prefix, '--expect-revision=-1'],
    ['postpone', prefix, tomorrow, '--expect-revision=abc'],
    ['postpone', prefix, tomorrow, '--expect-revision=-1'],
    ['trash', prefix, '--expect-revision=abc'],
    ['trash', prefix, '--expect-revision=-1'],
  ];
  for (const args of cases) {
    const result = await runJson(dataDir, args);
    assert.equal(result.code, 3, `${args.join(' ')}: ${result.stderr}`);
    assert.equal(result.stdout, '');
    const payload = JSON.parse(result.stderr);
    assert.equal(payload.error.name, 'ValidationError');
    assert.match(payload.error.message, /expectedRevision 必须是非负整数/);

    const shown = JSON.parse((await runJson(dataDir, ['show', prefix])).stdout).task;
    assert.equal(shown.revision, 0);
    assert.equal(shown.lifecycle, 'todo');
    assert.equal(shown.scheduledDate, today);
    assert.equal(shown.trashedAt, null);
  }
});

test('done 完成重复任务时生成下一实例', async (t) => {
  const dataDir = await makeDataDir(t);
  const context = await createCliContext({ dataDir });
  try {
    const { task } = await context.recurringService.createTemplate({
      title: '每日站会',
      scheduledDate: '2026-12-03',
      recurrence: { frequency: 'daily', interval: 1 },
    });
    const { out, io } = capture();
    assert.equal(await runCli(['done', task.id, '--json', '--data-dir', dataDir], io), 0);
    const result = JSON.parse(out.stdout);
    assert.equal(result.task.lifecycle, 'completed');
    assert.equal(result.nextTaskCreated, true);
    assert.equal(result.nextTask.scheduledDate, '2026-12-04');
    assert.equal((await context.repositories.tasks.list()).length, 2);
  } finally {
    context.close();
  }
});

test('done 对含未完成子任务的父任务：默认拒绝，--force 级联完成', async (t) => {
  const dataDir = await makeDataDir(t);
  const context = await createCliContext({ dataDir });
  try {
    const { task: parent } = await context.taskService.create({
      title: '上线', scheduledDate: '2026-12-03',
    });
    await context.subtaskService.createSubtask(parent.id, { title: '回归' });
    const { out, io } = capture();
    assert.equal(await runCli(['done', parent.id, '--json', '--data-dir', dataDir], io), 3);
    assert.match(out.stderr, /未完成子任务/);

    out.stdout = '';
    out.stderr = '';
    assert.equal(await runCli(['done', parent.id, '--json', '--force', '--data-dir', dataDir], io), 0);
    const result = JSON.parse(out.stdout);
    assert.equal(result.task.lifecycle, 'completed');
    assert.equal(result.completedChildren.length, 1);
    const stored = await context.repositories.tasks.list({ parentId: parent.id });
    assert.equal(stored[0].lifecycle, 'completed');
  } finally {
    context.close();
  }
});

test('start 开始任务并拒绝重复开始、回收站任务和 revision 冲突/非法值', async (t) => {
  const dataDir = await makeDataDir(t);

  const created = JSON.parse((await runJson(dataDir, ['add', '开始任务', '--date', 'today'])).stdout).task;
  const started = await runJson(dataDir, ['start', created.id.slice(0, 8)]);
  assert.equal(started.code, 0);
  assert.equal(JSON.parse(started.stdout).task.lifecycle, 'in_progress');

  const again = await runJson(dataDir, ['start', created.id.slice(0, 8)]);
  assert.equal(again.code, 3);
  assert.equal(JSON.parse(again.stderr).error.name, 'TransitionError');

  const trashed = JSON.parse((await runJson(dataDir, ['add', '已删任务', '--date', 'today'])).stdout).task;
  await runJson(dataDir, ['trash', trashed.id.slice(0, 8)]);
  const startTrashed = await runJson(dataDir, ['start', trashed.id.slice(0, 8)]);
  assert.equal(startTrashed.code, 3);
  assert.equal(JSON.parse(startTrashed.stderr).error.name, 'TransitionError');

  const conflict = JSON.parse((await runJson(dataDir, ['add', '冲突任务', '--date', 'today'])).stdout).task;
  const mismatch = await runJson(dataDir, ['start', conflict.id.slice(0, 8), '--expect-revision', '5']);
  assert.equal(mismatch.code, 4);
  assert.equal(JSON.parse(mismatch.stderr).error.name, 'ConflictError');

  const invalid = await runJson(dataDir, ['start', conflict.id.slice(0, 8), '--expect-revision', 'abc']);
  assert.equal(invalid.code, 3);
  assert.equal(JSON.parse(invalid.stderr).error.name, 'ValidationError');

  const missing = await runJson(dataDir, ['start']);
  assert.equal(missing.code, 2);
});

test('postpone 延期到未来日期并拒绝缺少日期、非未来日期、无效日期与冲突', async (t) => {
  const dataDir = await makeDataDir(t);
  const today = toLocalDate(new Date());
  const tomorrow = addLocalDays(today, 1);

  const created = JSON.parse((await runJson(dataDir, ['add', '延期任务', '--date', 'today'])).stdout).task;
  const postponed = await runJson(dataDir, ['postpone', created.id.slice(0, 8), tomorrow]);
  assert.equal(postponed.code, 0);
  assert.equal(JSON.parse(postponed.stdout).task.scheduledDate, tomorrow);

  const missingDate = await runJson(dataDir, ['postpone', created.id.slice(0, 8)]);
  assert.equal(missingDate.code, 2);
  assert.match(JSON.parse(missingDate.stderr).error.message, /需要任务 ID 与日期/);

  const sameDay = await runJson(dataDir, ['postpone', created.id.slice(0, 8), tomorrow]);
  assert.equal(sameDay.code, 3);
  assert.equal(JSON.parse(sameDay.stderr).error.name, 'ValidationError');
  assert.match(JSON.parse(sameDay.stderr).error.message, /之后/);

  const invalidDate = await runJson(dataDir, ['postpone', created.id.slice(0, 8), 'not-a-date']);
  assert.equal(invalidDate.code, 3);
  assert.equal(JSON.parse(invalidDate.stderr).error.name, 'ValidationError');

  const conflict = JSON.parse((await runJson(dataDir, ['add', '冲突任务', '--date', 'today'])).stdout).task;
  const mismatch = await runJson(dataDir, [
    'postpone', conflict.id.slice(0, 8), addLocalDays(today, 3), '--expect-revision', '7',
  ]);
  assert.equal(mismatch.code, 4);
  assert.equal(JSON.parse(mismatch.stderr).error.name, 'ConflictError');
});

test('trash 移入回收站后仍可 show，重复操作与 revision 冲突被拒绝', async (t) => {
  const dataDir = await makeDataDir(t);
  const created = JSON.parse((await runJson(dataDir, ['add', '回收任务', '--date', 'today'])).stdout).task;

  const trashed = await runJson(dataDir, ['trash', created.id.slice(0, 8)]);
  assert.equal(trashed.code, 0);
  assert.equal(typeof JSON.parse(trashed.stdout).task.trashedAt, 'string');

  const shown = await runJson(dataDir, ['show', created.id.slice(0, 8)]);
  assert.equal(shown.code, 0);
  assert.equal(typeof JSON.parse(shown.stdout).task.trashedAt, 'string');

  const again = await runJson(dataDir, ['trash', created.id.slice(0, 8)]);
  assert.equal(again.code, 3);
  assert.equal(JSON.parse(again.stderr).error.name, 'TransitionError');

  const conflict = JSON.parse((await runJson(dataDir, ['add', '冲突任务', '--date', 'today'])).stdout).task;
  const mismatch = await runJson(dataDir, ['trash', conflict.id.slice(0, 8), '--expect-revision', '5']);
  assert.equal(mismatch.code, 4);
  assert.equal(JSON.parse(mismatch.stderr).error.name, 'ConflictError');

  const missing = await runJson(dataDir, ['trash']);
  assert.equal(missing.code, 2);
});

test('CLI 与 Web/HTTP 读写同一数据目录', async (t) => {
  const dataDir = await makeDataDir(t);
  const app = await createServerApp({ dataDir });
  try {
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(0, '127.0.0.1', resolve);
    });
    const port = app.instance.server.address().port;
    const http = createHttpRepositories({
      baseUrl: `http://127.0.0.1:${port}`,
      getConfig: async () => ({ token: app.instance.token }),
    });

    const { out, io } = capture();
    assert.equal(await runCli(['add', 'CLI 任务', '--date', 'inbox', '--json', '--data-dir', dataDir], io), 0);
    const created = JSON.parse(out.stdout).task;
    assert.equal((await http.tasks.get(created.id)).title, 'CLI 任务');

    const webTask = createTask({ title: '网页任务' }, '2026-12-03T08:00:00.000Z', 'web-task-1');
    await http.tasks.create(webTask, {
      id: 'web-event-1', taskId: webTask.id, type: 'CREATE', occurredAt: '2026-12-03T08:00:00.000Z', detail: null,
    });

    out.stdout = '';
    assert.equal(await runCli(['list', 'inbox', '--json', '--data-dir', dataDir], io), 0);
    assert.deepEqual(JSON.parse(out.stdout).map((task) => task.title).sort(), ['CLI 任务', '网页任务']);
  } finally {
    await app.close();
  }
});
