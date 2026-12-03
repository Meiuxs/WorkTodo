import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCommandHandler } from '../../server/http/command.js';
import { createServerApp } from '../../server/app.js';
import { openBrowser, serve, startServer } from '../../server/main.js';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';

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

function commandBody(repo, method, args) {
  return JSON.stringify({ repo, method, args });
}

async function postCommand(base, token, repo, method, args) {
  return sendJson(`${base}/api/v1/data`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-worktodo-token': token },
    body: commandBody(repo, method, args),
  });
}

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('等待条件超时');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('HTTP 指令拒绝非白名单方法，并为分类迁移生成事件', async () => {
  const calls = [];
  const handler = createCommandHandler({
    repositories: {
      tasks: {
        deleteCategoryAndMoveTasks: async (...args) => { calls.push(args); return []; },
        replaceAll: async () => { throw new Error('不应调用'); },
      },
    },
    now: () => '2026-12-03T08:00:00.000Z',
    generateId: () => 'generated',
  });
  await assert.rejects(() => handler({ repo: 'tasks', method: 'replaceAll', args: [{}] }), /不支持/);
  await handler({ repo: 'tasks', method: 'deleteCategoryAndMoveTasks', args: ['c1', null, {}] });
  assert.equal(calls.length, 1);
  assert.equal(typeof calls[0][2].createEvent, 'function');
  assert.equal(calls[0][2].updatedAt, '2026-12-03T08:00:00.000Z');
});

test('白名单拒绝批量替换、导出与未知仓储/方法，且不触碰仓储', async () => {
  let touched = false;
  const repositories = {
    tasks: {
      replaceAll: async () => { touched = true; },
      get: async () => { touched = true; },
    },
    resources: { exportAll: async () => { touched = true; } },
  };
  const handler = createCommandHandler({ repositories, now: () => NOW, generateId: () => 'event' });

  for (const command of [
    { repo: 'tasks', method: 'replaceAll', args: [{}] },
    { repo: 'resources', method: 'exportAll', args: [] },
    { repo: 'tasks', method: 'unknownMethod', args: [] },
    { repo: 'unknownRepo', method: 'list', args: [] },
  ]) {
    await assert.rejects(() => handler(command), (error) => {
      assert.equal(error.name, 'ValidationError');
      assert.match(error.message, /不支持/);
      return true;
    });
  }
  assert.equal(touched, false);
});

test('tasks.deleteCategoryAndMoveTasks 注入确定的事件 id、时间与迁移明细', async () => {
  let captured;
  const handler = createCommandHandler({
    repositories: {
      tasks: {
        deleteCategoryAndMoveTasks: async (...args) => { captured = args; return []; },
      },
    },
    now: () => '2026-12-03T09:00:00.000Z',
    generateId: () => 'generated-event',
  });

  await handler({
    repo: 'tasks',
    method: 'deleteCategoryAndMoveTasks',
    args: ['c1', 'c2', { updatedAt: NOW }],
  });

  const [categoryId, destinationCategoryId, options] = captured;
  assert.equal(categoryId, 'c1');
  assert.equal(destinationCategoryId, 'c2');
  assert.equal(options.updatedAt, NOW);
  assert.deepEqual(options.createEvent({ id: 'task-9' }), {
    id: 'generated-event',
    taskId: 'task-9',
    type: 'EDIT',
    occurredAt: NOW,
    detail: { fromCategoryId: 'c1', toCategoryId: 'c2' },
  });
});

test('tags.deleteAndDetach 注入确定的事件 id、时间与移除标签明细', async () => {
  let captured;
  const handler = createCommandHandler({
    repositories: {
      tags: {
        deleteAndDetach: async (...args) => { captured = args; return undefined; },
      },
    },
    now: () => '2026-12-03T10:00:00.000Z',
    generateId: () => 'generated-tag-event',
  });

  const result = await handler({ repo: 'tags', method: 'deleteAndDetach', args: ['tag-1', { updatedAt: NOW }] });

  assert.equal(result, undefined);
  const [id, options] = captured;
  assert.equal(id, 'tag-1');
  assert.equal(options.updatedAt, NOW);
  assert.deepEqual(options.createEvent({ id: 'task-7' }), {
    id: 'generated-tag-event',
    taskId: 'task-7',
    type: 'EDIT',
    occurredAt: NOW,
    detail: { removedTagId: 'tag-1' },
  });
});

test('普通方法原样转发参数并保留返回值', async () => {
  const firstArg = { nested: ['value'] };
  const expected = { ok: true, id: 't1' };
  let receivedArgs;
  const handler = createCommandHandler({
    repositories: {
      tasks: {
        get: async (...args) => { receivedArgs = args; return expected; },
      },
    },
    now: () => NOW,
    generateId: () => 'unused',
  });

  const result = await handler({ repo: 'tasks', method: 'get', args: [firstArg, 'extra'] });

  assert.equal(receivedArgs.length, 2);
  assert.strictEqual(receivedArgs[0], firstArg);
  assert.equal(receivedArgs[1], 'extra');
  assert.strictEqual(result, expected);
});

test('并发指令按到达顺序串行执行，不出现并发事务错误', async () => {
  const order = [];
  const handler = createCommandHandler({
    repositories: {
      tasks: {
        list: async (label) => {
          order.push(`start:${label}`);
          await new Promise((resolve) => setTimeout(resolve, 5));
          order.push(`end:${label}`);
          return label;
        },
      },
    },
    now: () => NOW,
    generateId: () => 'unused',
  });

  const results = await Promise.all([
    handler({ repo: 'tasks', method: 'list', args: ['a'] }),
    handler({ repo: 'tasks', method: 'list', args: ['b'] }),
  ]);

  assert.deepEqual(order, ['start:a', 'end:a', 'start:b', 'end:b']);
  assert.deepEqual(results, ['a', 'b']);
});

test('单条指令失败不会阻塞后续指令', async () => {
  const handler = createCommandHandler({
    repositories: {
      tasks: {
        get: async (id) => {
          if (id === 'missing') throw new Error('任务不存在');
          return { id };
        },
      },
    },
    now: () => NOW,
    generateId: () => 'unused',
  });

  const failed = handler({ repo: 'tasks', method: 'get', args: ['missing'] });
  const succeeded = handler({ repo: 'tasks', method: 'get', args: ['t1'] });
  await assert.rejects(() => failed, /任务不存在/);
  assert.deepEqual(await succeeded, { id: 't1' });
});

test('createServerApp 装配 SQLite 与 HTTP，创建任务后可读回', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-http-app-'));
  let app;
  try {
    app = await createServerApp({ dataDir, version: '1.10.0' });
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(0, '127.0.0.1', resolve);
    });
    const base = `http://127.0.0.1:${app.instance.server.address().port}`;

    const config = await sendJson(`${base}/api/v1/config`);
    assert.equal(config.status, 200);
    assert.equal(config.json.version, '1.10.0');
    assert.equal(config.json.mode, 'web');
    const token = config.json.token;

    const task = createTask({ title: 'HTTP 集成任务' }, NOW, 't-http');
    const event = { id: 'e-http', taskId: 't-http', type: 'CREATE', occurredAt: NOW, detail: null };
    const created = await postCommand(base, token, 'tasks', 'create', [task, event]);
    assert.equal(created.status, 200);
    assert.deepEqual(created.json.result, task);

    const fetched = await postCommand(base, token, 'tasks', 'get', ['t-http']);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.json.result.id, 't-http');
    assert.equal(fetched.json.result.title, 'HTTP 集成任务');

    // close 必须同时释放 HTTP 与 SQLite，重复调用保持安全。
    await app.close();
    await app.close();
    app = null;
  } finally {
    await app?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('serve 在创建目录、加锁与打开数据库前拒绝非回环地址', async () => {
  const parent = await mkdtemp(path.join(os.tmpdir(), 'worktodo-serve-host-'));
  const dataDir = path.join(parent, 'nested');
  try {
    await assert.rejects(() => serve({ host: '0.0.0.0', port: '0', dataDir }), /只支持回环地址/);
    assert.equal(existsSync(dataDir), false);
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('startServer 获取并释放服务器锁，并用实际端口生成 URL', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-serve-lock-'));
  const lockFile = path.join(dataDir, 'server.lock');
  let first;
  try {
    first = await startServer({ port: 0, dataDir });
    assert.match(first.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(existsSync(lockFile));

    await assert.rejects(() => startServer({ port: 0, dataDir }), /另一个 WorkTodo 进程/);

    await first.close();
    first = null;
    assert.equal(existsSync(lockFile), false);

    const second = await startServer({ port: 0, dataDir });
    assert.match(second.url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    await second.close();
  } finally {
    await first?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('openBrowser 捕获 spawn 的异步错误与同步抛错，只记录警告', () => {
  const warnings = [];
  let errorHandler;
  const child = {
    on(event, handler) {
      if (event === 'error') errorHandler = handler;
      return this;
    },
    unref() {},
  };
  openBrowser('http://127.0.0.1:1/', { spawnImpl: () => child, warn: (message) => warnings.push(message) });
  assert.equal(typeof errorHandler, 'function');
  errorHandler(new Error('spawn xdg-open ENOENT'));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /无法自动打开浏览器/);
  assert.match(warnings[0], /spawn xdg-open ENOENT/);

  openBrowser('http://127.0.0.1:1/', {
    spawnImpl: () => { throw new Error('spawn 失败'); },
    warn: (message) => warnings.push(message),
  });
  assert.equal(warnings.length, 2);
  assert.match(warnings[1], /spawn 失败/);
});

test('serve 的 --open 失败只警告并保持运行，停止后释放锁', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-serve-open-'));
  const lockFile = path.join(dataDir, 'server.lock');
  const controller = new AbortController();
  const warnings = [];
  const writes = [];
  const fakeStdout = new EventEmitter();
  fakeStdout.write = (chunk) => { writes.push(String(chunk)); return true; };
  let serving;
  try {
    serving = serve({
      port: 0,
      dataDir,
      open: true,
      signal: controller.signal,
      opener: () => { throw new Error('spawn xdg-open ENOENT'); },
      stdout: fakeStdout,
      warn: (message) => warnings.push(message),
    });

    await waitFor(() => writes.length === 1 && warnings.length === 1);
    // --open 失败后服务器仍在监听，锁仍由当前实例持有。
    assert.ok(existsSync(lockFile));
    assert.match(warnings[0], /spawn xdg-open ENOENT/);

    controller.abort();
    await serving;
    serving = null;
    assert.equal(existsSync(lockFile), false);

    const second = await startServer({ port: 0, dataDir });
    await second.close();
    assert.equal(writes.length, 1);
    assert.match(writes[0], /^WORKTODO_LISTENING http:\/\/127\.0\.0\.1:\d+\/\n$/);
  } finally {
    controller.abort();
    await serving?.catch(() => {});
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('serve 在 stdout EPIPE 时正常关闭并释放锁', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-serve-epipe-'));
  const lockFile = path.join(dataDir, 'server.lock');
  const warnings = [];
  const fakeStdout = new EventEmitter();
  fakeStdout.write = () => {
    queueMicrotask(() => {
      const error = new Error('write EPIPE');
      error.code = 'EPIPE';
      fakeStdout.emit('error', error);
    });
    return false;
  };
  try {
    await serve({ port: 0, dataDir, stdout: fakeStdout, warn: (message) => warnings.push(message) });
    assert.equal(existsSync(lockFile), false);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /标准输出写入失败/);

    const second = await startServer({ port: 0, dataDir });
    await second.close();
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('startServer 运行期服务器错误会记录并关闭应用、释放锁', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-serve-runtime-'));
  const lockFile = path.join(dataDir, 'server.lock');
  const warnings = [];
  let started;
  try {
    started = await startServer({ port: 0, dataDir, warn: (message) => warnings.push(message) });
    started.app.instance.server.emit('error', new Error('运行期错误'));
    await waitFor(() => !existsSync(lockFile));
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /运行期错误/);

    await started.close();
    started = null;
    const second = await startServer({ port: 0, dataDir });
    await second.close();
  } finally {
    await started?.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('未知命令输出用法并以退出码 2 结束', () => {
  const mainPath = fileURLToPath(new URL('../../server/main.js', import.meta.url));
  const result = spawnSync(process.execPath, [mainPath, 'unknown-command'], {
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /用法：worktodo serve/);
  assert.equal(result.stdout, '');
});
