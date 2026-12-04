import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createServerApp } from '../../server/app.js';
import { createBackupHandler } from '../../server/http/backup.js';
import { createSerialQueue } from '../../server/http/serial-queue.js';

const NOW = '2026-12-03T08:00:00.000Z';
const TODAY = '2026-12-03';

function sendJson(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => { chunks.push(chunk); });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        resolve({ status: res.statusCode, headers: res.headers, body: text, json: text === '' ? null : JSON.parse(text) });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

function tokenHeaders(token, extra = {}) {
  return { 'content-type': 'application/json', 'x-worktodo-token': token, ...extra };
}

function makeTask(id, title, { scheduledDate = TODAY } = {}) {
  return {
    id,
    title,
    description: '',
    priority: 'none',
    categoryId: null,
    parentId: null,
    tagIds: [],
    seriesId: null,
    occurrenceKey: null,
    scheduledDate,
    firstScheduledDate: scheduledDate,
    startTime: null,
    dueTime: null,
    lifecycle: 'todo',
    revision: 0,
    createdAt: NOW,
    updatedAt: NOW,
    completedAt: null,
    cancelledAt: null,
    trashedAt: null,
  };
}

function makeBackup(tasks) {
  return {
    schemaVersion: 2,
    appVersion: '1.10.0',
    exportedAt: NOW,
    tasks,
    categories: [],
    events: [],
    tags: [],
    recurringTemplates: [],
    resources: [],
    taskResources: [],
    resourceCopyWarnings: 0,
    settings: {},
  };
}

async function startApp() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-http-backup-'));
  const app = await createServerApp({ dataDir, version: '1.10.0' });
  await new Promise((resolve, reject) => {
    app.instance.server.once('error', reject);
    app.instance.server.listen(0, '127.0.0.1', resolve);
  });
  return { app, dataDir, base: `http://127.0.0.1:${app.instance.server.address().port}`, token: app.instance.token };
}

async function stopApp({ app, dataDir }) {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
}

async function postCommand(base, token, repo, method, args) {
  return sendJson(`${base}/api/v1/data`, {
    method: 'POST',
    headers: tokenHeaders(token),
    body: JSON.stringify({ repo, method, args }),
  });
}

async function postBackup(base, token, action, body) {
  return sendJson(`${base}/api/v1/backup/${action}`, {
    method: 'POST',
    headers: tokenHeaders(token),
    body: JSON.stringify(body),
  });
}

test('备份端点要求令牌：POST 与 GET export 无令牌返回 401', async () => {
  const started = await startApp();
  try {
    for (const action of ['preview', 'import', 'clear']) {
      const res = await sendJson(`${started.base}/api/v1/backup/${action}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text: '{}', mode: 'merge' }),
      });
      assert.equal(res.status, 401, `${action} 无令牌应返回 401`);
      assert.equal(res.json.error.code, 'UNAUTHORIZED');
    }

    const exported = await sendJson(`${started.base}/api/v1/backup/export`);
    assert.equal(exported.status, 401);
    assert.equal(exported.json.error.code, 'UNAUTHORIZED');
  } finally {
    await stopApp(started);
  }
});

test('preview 返回备份中的任务数量且不写入数据', async () => {
  const started = await startApp();
  try {
    const backup = makeBackup([makeTask('11111111-1111-4111-8111-111111111111', '预览任务')]);
    const res = await postBackup(started.base, started.token, 'preview', { text: JSON.stringify(backup) });

    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.result.taskCount, 1);

    const list = await postCommand(started.base, started.token, 'tasks', 'list', []);
    assert.deepEqual(list.json.result, []);
  } finally {
    await stopApp(started);
  }
});

test('import merge 后任务数增加', async () => {
  const started = await startApp();
  try {
    const existing = makeTask('11111111-1111-4111-8111-111111111111', '本机任务');
    const created = await postCommand(started.base, started.token, 'tasks', 'create', [
      existing,
      { id: '22222222-2222-4222-8222-222222222222', taskId: existing.id, type: 'CREATE', occurredAt: NOW, detail: null },
    ]);
    assert.equal(created.status, 200);

    const incoming = makeBackup([makeTask('33333333-3333-4333-8333-333333333333', '导入任务')]);
    const imported = await postBackup(started.base, started.token, 'import', {
      text: JSON.stringify(incoming),
      mode: 'merge',
    });
    assert.equal(imported.status, 200);
    // importResult 返回合并后的快照规模：本机 1 条 + 导入 1 条。
    assert.equal(imported.json.result.taskCount, 2);

    const list = await postCommand(started.base, started.token, 'tasks', 'list', []);
    assert.deepEqual(list.json.result.map((task) => task.title).sort(), ['导入任务', '本机任务'].sort());
  } finally {
    await stopApp(started);
  }
});

test('export 返回可直接解析的原始 JSON，并带下载头', async () => {
  const started = await startApp();
  try {
    const res = await sendJson(`${started.base}/api/v1/backup/export`, {
      headers: { 'x-worktodo-token': started.token },
    });

    assert.equal(res.status, 200);
    assert.match(res.headers['content-type'], /^application\/json/);
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.match(res.headers['content-disposition'], /attachment; filename="worktodo-backup\.json"/);

    const backup = JSON.parse(res.body);
    assert.equal(backup.schemaVersion, 2);
    assert.equal(typeof backup.exportedAt, 'string');
    assert.deepEqual(backup.tasks, []);
  } finally {
    await stopApp(started);
  }
});

test('clear 后任务为 0', async () => {
  const started = await startApp();
  try {
    const task = makeTask('11111111-1111-4111-8111-111111111111', '待清除任务');
    await postCommand(started.base, started.token, 'tasks', 'create', [
      task,
      { id: '22222222-2222-4222-8222-222222222222', taskId: task.id, type: 'CREATE', occurredAt: NOW, detail: null },
    ]);

    const cleared = await postBackup(started.base, started.token, 'clear', {});
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.ok, true);

    const list = await postCommand(started.base, started.token, 'tasks', 'list', []);
    assert.deepEqual(list.json.result, []);
  } finally {
    await stopApp(started);
  }
});

test('未知备份操作返回 404，非 POST 返回 405，非 JSON 返回 415', async () => {
  const started = await startApp();
  try {
    const unknown = await postBackup(started.base, started.token, 'unknown', {});
    assert.equal(unknown.status, 404);

    const wrongMethod = await sendJson(`${started.base}/api/v1/backup/preview`, {
      method: 'GET',
      headers: { 'x-worktodo-token': started.token },
    });
    assert.equal(wrongMethod.status, 405);

    const wrongType = await sendJson(`${started.base}/api/v1/backup/preview`, {
      method: 'POST',
      headers: { 'x-worktodo-token': started.token, 'content-type': 'text/plain' },
      body: '{}',
    });
    assert.equal(wrongType.status, 415);

    const invalid = await sendJson(`${started.base}/api/v1/backup/preview`, {
      method: 'POST',
      headers: tokenHeaders(started.token),
      body: '{bad json',
    });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.json.error.code, 'VALIDATION');
  } finally {
    await stopApp(started);
  }
});

test('备份事务模式：export 与写入操作为 IMMEDIATE，preview 仍为 DEFERRED', async () => {
  const modes = [];
  const withTransaction = async (fn, mode) => {
    modes.push(mode);
    return fn();
  };
  const backupService = {
    previewImport: async () => ({ taskCount: 0 }),
    importBackup: async () => ({ taskCount: 0 }),
    createBackup: async () => ({ schemaVersion: 2 }),
    serializeBackup: () => '{}',
    clearAllData: async () => undefined,
  };
  const handler = createBackupHandler({
    backupService,
    queue: createSerialQueue(),
    withTransaction,
  });

  await handler('preview', { text: '{}' });
  await handler('import', { text: '{}', mode: 'merge' });
  await handler('export');
  await handler('clear', {});

  // export 会写 lastExportedAt；DEFERRED 的读快照升级写锁在并发写入下无法等待。
  assert.deepEqual(modes, ['DEFERRED', 'IMMEDIATE', 'IMMEDIATE', 'IMMEDIATE']);
});
