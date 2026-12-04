import assert from 'node:assert/strict';
import test from 'node:test';

import { createHttpBackupService } from '../../src/data/http-backup-service.js';

const BASE_URL = 'http://127.0.0.1:1';
const NOW = '2026-12-03T08:00:00.000Z';

function jsonResponse(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
    json: async () => body,
  };
}

function success(result = null, status = 200) {
  return jsonResponse({ ok: true, result }, { status });
}

function failure(error, status = 400) {
  return jsonResponse({ ok: false, error }, { status });
}

function createHarness(handler, { tokens = ['token-1'] } = {}) {
  const calls = [];
  let tokenIndex = 0;
  const service = createHttpBackupService({
    baseUrl: BASE_URL,
    getConfig: async () => ({ token: tokens[Math.min(tokenIndex, tokens.length - 1)] }),
    fetchImpl: async (url, init) => {
      tokenIndex += 1;
      const call = {
        url,
        method: init.method,
        headers: init.headers,
        body: init.body === undefined ? undefined : JSON.parse(init.body),
      };
      calls.push(call);
      return handler(call, calls.length);
    },
  });
  return { service, calls, tokenIndex: () => tokenIndex };
}

test('备份方法使用正确路径、令牌与 JSON 请求体', async () => {
  const { service, calls } = createHarness(async (call) => {
    if (call.url.endsWith('/preview')) return success({ taskCount: 2 });
    if (call.url.endsWith('/import')) return success({ taskCount: 3 });
    return success(null);
  });

  assert.deepEqual(await service.previewImport('backup-text'), { taskCount: 2 });
  assert.deepEqual(await service.importBackup('backup-text', 'merge'), { taskCount: 3 });
  assert.equal(await service.clearAllData(), null);

  assert.deepEqual(calls.map(({ url, method }) => ({ url, method })), [
    { url: `${BASE_URL}/api/v1/backup/preview`, method: 'POST' },
    { url: `${BASE_URL}/api/v1/backup/import`, method: 'POST' },
    { url: `${BASE_URL}/api/v1/backup/clear`, method: 'POST' },
  ]);
  assert.deepEqual(calls[0].body, { text: 'backup-text' });
  assert.deepEqual(calls[1].body, { text: 'backup-text', mode: 'merge' });
  assert.deepEqual(calls[2].body, {});
  for (const call of calls) {
    assert.equal(call.headers['Content-Type'], 'application/json');
    assert.equal(call.headers['X-WorkTodo-Token'], 'token-1');
  }
});

test('createBackup 用 GET 读取原始导出并原样返回 JSON', async () => {
  const backup = { schemaVersion: 2, exportedAt: NOW, tasks: [] };
  const { service, calls } = createHarness(async () => jsonResponse(backup));

  assert.deepEqual(await service.createBackup(), backup);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/backup/export`);
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[0].headers['X-WorkTodo-Token'], 'token-1');
  assert.equal(calls[0].body, undefined);
});

test('serializeBackup 输出两空格缩进的 JSON', () => {
  const { service } = createHarness(async () => success(null));
  assert.equal(service.serializeBackup({ schemaVersion: 2, tasks: [] }), '{\n  "schemaVersion": 2,\n  "tasks": []\n}');
});

test('POST 错误重建 ValidationError 并保留消息', async () => {
  const { service } = createHarness(async () => failure({
    name: 'ValidationError', code: 'VALIDATION', message: '缺少备份内容',
  }));

  await assert.rejects(() => service.previewImport(''), (error) => {
    assert.equal(error.name, 'ValidationError');
    assert.equal(error.message, '缺少备份内容');
    return true;
  });
});

test('createBackup 非 2xx 时解析 error.message 抛错', async () => {
  const { service } = createHarness(async () => failure({
    name: 'UnauthorizedError', code: 'UNAUTHORIZED', message: '令牌无效',
  }, 401));

  await assert.rejects(() => service.createBackup(), (error) => {
    assert.equal(error.name, 'UnauthorizedError');
    assert.equal(error.message, '令牌无效');
    return true;
  });
});

test('401 刷新配置后只重试一次（POST 与 GET）', async () => {
  const tokens = ['stale', 'fresh'];
  const handler = async (call) => (
    call.headers['X-WorkTodo-Token'] === 'fresh'
      ? (call.method === 'GET' ? jsonResponse({ schemaVersion: 2 }) : success({ taskCount: 1 }))
      : failure({ name: 'UnauthorizedError', code: 'UNAUTHORIZED', message: '令牌无效' }, 401)
  );

  const postHarness = createHarness(handler, { tokens });
  assert.deepEqual(await postHarness.service.previewImport('text'), { taskCount: 1 });
  assert.deepEqual(postHarness.calls.map((call) => call.headers['X-WorkTodo-Token']), ['stale', 'fresh']);
  assert.equal(postHarness.tokenIndex(), 2);

  const getHarness = createHarness(handler, { tokens });
  assert.deepEqual(await getHarness.service.createBackup(), { schemaVersion: 2 });
  assert.deepEqual(getHarness.calls.map((call) => call.headers['X-WorkTodo-Token']), ['stale', 'fresh']);
  assert.equal(getHarness.tokenIndex(), 2);
});

test('第二次 401 直接抛出错误，不再重试', async () => {
  let configCalls = 0;
  let fetchCalls = 0;
  const service = createHttpBackupService({
    baseUrl: BASE_URL,
    getConfig: async () => {
      configCalls += 1;
      return { token: `t${configCalls}` };
    },
    fetchImpl: async () => {
      fetchCalls += 1;
      return failure({ name: 'UnauthorizedError', code: 'UNAUTHORIZED', message: '令牌无效' }, 401);
    },
  });

  await assert.rejects(() => service.previewImport('text'), (error) => {
    assert.equal(error.name, 'UnauthorizedError');
    assert.equal(error.message, '令牌无效');
    return true;
  });
  assert.equal(fetchCalls, 2);
  assert.equal(configCalls, 2);
});

test('非 JSON 与空响应抛出清晰错误而非 SyntaxError', async () => {
  for (const response of [
    { ok: false, status: 500, text: async () => '<html>Bad Gateway</html>' },
    { ok: true, status: 200, text: async () => '' },
  ]) {
    const service = createHttpBackupService({
      baseUrl: BASE_URL,
      getConfig: async () => ({ token: 't' }),
      fetchImpl: async () => response,
    });
    await assert.rejects(() => service.createBackup(), (error) => {
      assert.ok(error instanceof Error);
      assert.notEqual(error.name, 'SyntaxError');
      assert.match(error.message, /响应|无法解析/);
      return true;
    });
  }
});
