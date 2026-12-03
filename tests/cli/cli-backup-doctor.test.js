import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runCli } from '../../cli/main.js';
import { createCliContext } from '../../cli/context.js';

const NOW = '2026-12-03T08:00:00.000Z';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const TAG_ID = '22222222-2222-4222-8222-222222222222';
const TASK_1 = '33333333-3333-4333-8333-333333333333';
const TASK_2 = '44444444-4444-4444-8444-444444444444';
const TEMPLATE_ID = '55555555-5555-4555-8555-555555555555';

function capture() {
  const out = { stdout: '', stderr: '' };
  return { out, io: { stdout: { write: (v) => { out.stdout += v; } }, stderr: { write: (v) => { out.stderr += v; } } } };
}

function task(id, title) {
  return {
    id, title, description: '', priority: 'none', categoryId: null, parentId: null,
    tagIds: [], seriesId: null, occurrenceKey: null,
    scheduledDate: '2026-12-03', firstScheduledDate: '2026-12-03',
    startTime: null, dueTime: null, lifecycle: 'todo', revision: 0,
    createdAt: NOW, updatedAt: NOW, completedAt: null, trashedAt: null,
  };
}

test('import 扩展备份后数量一致，旧版 v2 模板可导入并可导出', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  try {
    const backup = JSON.stringify({
      schemaVersion: 2, appVersion: '1.10.0', exportedAt: NOW,
      tasks: [task(TASK_1, '写周报'), task(TASK_2, '客户回访')],
      categories: [{ id: CATEGORY_ID, name: '销售', createdAt: NOW, updatedAt: NOW }],
      events: [
        { id: '66666666-6666-4666-8666-666666666666', taskId: TASK_1, type: 'CREATE', occurredAt: NOW, detail: null },
        { id: '77777777-7777-4777-8777-777777777777', taskId: TASK_2, type: 'CREATE', occurredAt: NOW, detail: null },
      ],
      tags: [{ id: TAG_ID, name: '客户', createdAt: NOW, updatedAt: NOW }],
      // 旧版 v2 模板只有这四个字段，没有 scheduledDate/recurrence。
      recurringTemplates: [{ id: TEMPLATE_ID, title: '旧模板', active: true, updatedAt: NOW }],
      resources: [], taskResources: [], resourceCopyWarnings: 0, settings: {},
    });
    const file = path.join(dataDir, 'backup.json');
    await writeFile(file, backup);
    const { out, io } = capture();
    assert.equal(await runCli(['import', file, '--replace', '--json', '--data-dir', dataDir], io), 0);
    const imported = JSON.parse(out.stdout);
    assert.equal(imported.taskCount, 2);
    assert.equal(imported.categoryCount, 1);
    assert.equal(imported.eventCount, 2);

    out.stdout = '';
    const exportedFile = path.join(dataDir, 'exported.json');
    assert.equal(await runCli(['export', exportedFile, '--json', '--data-dir', dataDir], io), 0);
    const exported = JSON.parse(await readFile(exportedFile, 'utf8'));
    assert.equal(exported.tasks.length, 2);
    assert.equal(exported.categories.length, 1);
    assert.equal(exported.tags.length, 1);
    assert.equal(exported.events.length, 2);
    assert.equal(exported.recurringTemplates.length, 1);
    assert.deepEqual(exported.recurringTemplates[0], {
      id: TEMPLATE_ID, title: '旧模板', active: true, updatedAt: NOW,
    });

    out.stdout = '';
    assert.equal(await runCli(['doctor', '--json', '--data-dir', dataDir], io), 0);
    assert.equal(JSON.parse(out.stdout).schemaVersion, 1);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('服务器运行时拒绝导入', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  try {
    // 先把 schema 迁移到当前版本，否则 runCli 会在 openDatabase 阶段就因 server.lock
    // 拒绝迁移，测不到 import.js 自己的检查分支。
    const context = await createCliContext({ dataDir });
    context.close();
    const file = path.join(dataDir, 'backup.json');
    await writeFile(file, '{}');
    await writeFile(path.join(dataDir, 'server.lock'), JSON.stringify({
      pid: process.pid, createdAt: '2026-12-03T08:00:00.000Z',
    }));
    const { out, io } = capture();
    assert.equal(await runCli(['import', file, '--json', '--data-dir', dataDir], io), 5);
    assert.match(out.stderr, /服务器正在运行/);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
