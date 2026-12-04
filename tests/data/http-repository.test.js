import assert from 'node:assert/strict';
import test from 'node:test';

import { createHttpRepositories } from '../../src/data/http-repository.js';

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
  const repositories = createHttpRepositories({
    baseUrl: BASE_URL,
    getConfig: async () => ({ token: tokens[Math.min(tokenIndex, tokens.length - 1)] }),
    fetchImpl: async (url, init) => {
      tokenIndex += 1;
      const call = {
        url,
        method: init.method,
        headers: init.headers,
        body: JSON.parse(init.body),
      };
      calls.push(call);
      return handler(call, calls.length);
    },
  });
  return { repositories, calls, tokenIndex: () => tokenIndex };
}

test('HTTP 适配器剔除尾部 undefined 并把 null 还原为 undefined', async () => {
  const { repositories, calls } = createHarness(async () => success(null));

  assert.equal(await repositories.tasks.get('missing'), undefined);
  assert.deepEqual(calls[0].body.args, ['missing']);
  assert.equal(calls[0].url, `${BASE_URL}/api/v1/data`);
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers['X-WorkTodo-Token'], 'token-1');
  assert.deepEqual(calls[0].body, { repo: 'tasks', method: 'get', args: ['missing'] });

  await repositories.tasks.list();
  assert.deepEqual(calls[1].body.args, []);

  await repositories.tasks.update({ id: 't1' }, 0, undefined);
  assert.deepEqual(calls[2].body.args, [{ id: 't1' }, 0]);
});

test('可空方法把 null 还原为 undefined', async () => {
  const { repositories, calls } = createHarness(async () => success(null));

  assert.equal(await repositories.tasks.get('t1'), undefined);
  assert.equal(await repositories.tasks.findByOccurrenceKey('series:2026-12-03'), undefined);
  assert.equal(await repositories.tasks.getCategory('c1'), undefined);
  assert.equal(await repositories.tags.get('tag1'), undefined);
  assert.equal(await repositories.templates.get('tpl1'), undefined);
  assert.equal(await repositories.settings.getSettings(), undefined);
  assert.equal(await repositories.settings.getMetadata(), undefined);
  assert.equal(await repositories.resources.get('r1'), undefined);
  assert.equal(calls.length, 8);
});

test('可空方法返回对象时原样保留', async () => {
  const { repositories } = createHarness(async () => success({ id: 't1', title: '报价' }));
  assert.deepEqual(await repositories.tasks.get('t1'), { id: 't1', title: '报价' });
});

test('void 方法把 null 还原为 undefined 且不返回值', async () => {
  const { repositories, calls } = createHarness(async () => success(null));

  assert.equal(await repositories.resources.delete('r1'), undefined);
  assert.equal(await repositories.tags.deleteAndDetach('tag1', { updatedAt: NOW }), undefined);
  assert.equal(await repositories.resources.attachTask('t1', 'r1'), undefined);
  assert.equal(await repositories.resources.detachTask('t1', 'r1'), undefined);
  assert.equal(calls.length, 4);
  assert.deepEqual(calls[3].body.args, ['t1', 'r1']);
});

test('错误重建：ConflictError 携带实体 id', async () => {
  const { repositories } = createHarness(async () => failure({
    name: 'ConflictError',
    code: 'CONFLICT',
    message: '资料 r1 已被其他编辑更新',
    entityId: 'r1',
  }, 409));

  await assert.rejects(() => repositories.resources.update({ id: 'r1' }, 0), (error) => {
    assert.equal(error.name, 'ConflictError');
    assert.equal(error.taskId, 'r1');
    assert.match(error.message, /r1/);
    return true;
  });
});

test('错误重建：ValidationError 与 TransitionError 保留 message', async () => {
  const validations = createHarness(async () => failure({
    name: 'ValidationError', code: 'VALIDATION', message: '标题不能为空',
  }));
  await assert.rejects(() => validations.repositories.tasks.create({}), (error) => {
    assert.equal(error.name, 'ValidationError');
    assert.equal(error.message, '标题不能为空');
    return true;
  });

  const transitions = createHarness(async () => failure({
    name: 'TransitionError', code: 'TRANSITION', message: '任务已完成，不能再完成',
  }));
  await assert.rejects(() => transitions.repositories.tasks.update({ id: 't1' }, 0), (error) => {
    assert.equal(error.name, 'TransitionError');
    assert.equal(error.message, '任务已完成，不能再完成');
    return true;
  });
});

test('错误重建：未知错误名保留 name 与 message', async () => {
  const { repositories } = createHarness(async () => failure({
    name: 'BusyError', code: 'BUSY', message: '数据库正忙，请稍后重试',
  }, 503));

  await assert.rejects(() => repositories.tasks.list(), (error) => {
    assert.equal(error.name, 'BusyError');
    assert.equal(error.message, '数据库正忙，请稍后重试');
    return true;
  });
});

test('错误体缺少 error 字段时仍抛出错误', async () => {
  const { repositories } = createHarness(async () => jsonResponse({ ok: false }, { status: 500 }));
  await assert.rejects(() => repositories.tasks.list(), (error) => {
    assert.ok(error instanceof Error);
    assert.ok(error.message.length > 0);
    return true;
  });
});

test('401 刷新配置后只重试一次', async () => {
  const tokens = ['stale', 'fresh'];
  const { repositories, calls, tokenIndex } = createHarness(async (call) => (
    call.headers['X-WorkTodo-Token'] === 'fresh'
      ? success({ id: 't1' })
      : failure({ name: 'UnauthorizedError', code: 'UNAUTHORIZED', message: '令牌无效' }, 401)
  ), { tokens });

  assert.deepEqual(await repositories.tasks.get('t1'), { id: 't1' });
  assert.deepEqual(calls.map((call) => call.headers['X-WorkTodo-Token']), ['stale', 'fresh']);
  assert.equal(tokenIndex(), 2);
});

test('配置读取失败后下一次调用可恢复', async () => {
  let configCalls = 0;
  let fetchCalls = 0;
  const repositories = createHttpRepositories({
    baseUrl: BASE_URL,
    getConfig: async () => {
      configCalls += 1;
      if (configCalls === 1) throw new Error('配置读取失败');
      return { token: 'fresh' };
    },
    fetchImpl: async () => {
      fetchCalls += 1;
      return success({ id: 't1' });
    },
  });

  await assert.rejects(() => repositories.tasks.get('t1'), /配置读取失败/);
  assert.equal(fetchCalls, 0);

  assert.deepEqual(await repositories.tasks.get('t1'), { id: 't1' });
  assert.equal(configCalls, 2);
  assert.equal(fetchCalls, 1);
});

test('并发 401 只触发一次配置刷新', async () => {
  let configCalls = 0;
  const requestTokens = [];
  const repositories = createHttpRepositories({
    baseUrl: BASE_URL,
    getConfig: async () => {
      configCalls += 1;
      return { token: `token-${configCalls}` };
    },
    fetchImpl: async (url, init) => {
      const token = init.headers['X-WorkTodo-Token'];
      requestTokens.push(token);
      if (token === 'token-1') {
        return failure({ name: 'UnauthorizedError', code: 'UNAUTHORIZED', message: '令牌无效' }, 401);
      }
      return success([]);
    },
  });

  await Promise.all([repositories.tasks.list(), repositories.tasks.list()]);

  assert.equal(configCalls, 2);
  assert.equal(requestTokens.filter((token) => token === 'token-1').length, 2);
  assert.equal(requestTokens.filter((token) => token === 'token-2').length, 2);
});

test('重试前丢弃第一个 401 响应体', async () => {
  let cancelled = 0;
  let fetchCalls = 0;
  const repositories = createHttpRepositories({
    baseUrl: BASE_URL,
    getConfig: async () => ({ token: fetchCalls === 0 ? 'stale' : 'fresh' }),
    fetchImpl: async () => {
      fetchCalls += 1;
      if (fetchCalls === 1) {
        return {
          ok: false,
          status: 401,
          body: { cancel: async () => { cancelled += 1; } },
          text: async () => JSON.stringify({ ok: false, error: { name: 'UnauthorizedError', message: '令牌无效' } }),
        };
      }
      return success([]);
    },
  });

  assert.deepEqual(await repositories.tasks.list(), []);
  assert.equal(cancelled, 1);
  assert.equal(fetchCalls, 2);
});

test('第二次 401 直接抛出错误，不再重试', async () => {
  let fetchCalls = 0;
  let configCalls = 0;
  const repositories = createHttpRepositories({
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

  await assert.rejects(() => repositories.tasks.list(), (error) => {
    assert.equal(error.name, 'UnauthorizedError');
    assert.equal(error.message, '令牌无效');
    return true;
  });
  assert.equal(fetchCalls, 2);
  assert.equal(configCalls, 2);
});

test('非 JSON 响应抛出清晰错误而非 SyntaxError', async () => {
  const repositories = createHttpRepositories({
    baseUrl: BASE_URL,
    getConfig: async () => ({ token: 't' }),
    fetchImpl: async () => ({
      ok: false,
      status: 500,
      text: async () => '<html><body>Bad Gateway</body></html>',
    }),
  });

  await assert.rejects(() => repositories.tasks.list(), (error) => {
    assert.ok(error instanceof Error);
    assert.notEqual(error.name, 'SyntaxError');
    assert.match(error.message, /无法解析/);
    return true;
  });
});

test('空响应体与无法解析的 json() 都抛出错误', async () => {
  const responses = [
    { ok: true, status: 200, text: async () => '' },
    { ok: false, status: 500, text: async () => 'not json' },
    { ok: false, status: 500, json: async () => { throw new SyntaxError('Unexpected token <'); } },
  ];

  for (const response of responses) {
    const repositories = createHttpRepositories({
      baseUrl: BASE_URL,
      getConfig: async () => ({ token: 't' }),
      fetchImpl: async () => response,
    });
    await assert.rejects(() => repositories.tasks.list(), (error) => {
      assert.ok(error instanceof Error);
      assert.notEqual(error.name, 'SyntaxError');
      assert.match(error.message, /响应|无法解析/);
      return true;
    });
  }
});

test('资料 Blob 在 create/update/get/listForTask 中往返', async () => {
  const helloBase64 = Buffer.from('hello').toString('base64');
  const { repositories, calls } = createHarness(async (call) => {
    const { method } = call.body;
    if (method === 'create' || method === 'update') {
      return success({ ...call.body.args[0], blob: call.body.args[0].blob });
    }
    if (method === 'get') {
      return success({
        id: 'r1',
        type: 'file',
        blob: { __worktodoBlob: true, mimeType: 'text/plain', base64: helloBase64 },
      });
    }
    if (method === 'listForTask') {
      return success([{
        id: 'r1',
        type: 'file',
        blob: { __worktodoBlob: true, mimeType: 'text/plain', base64: helloBase64 },
      }]);
    }
    return success(null);
  });

  const blob = new Blob(['hello'], { type: 'text/plain' });

  const created = await repositories.resources.create({ id: 'r1', type: 'file', blob });
  assert.deepEqual(calls[0].body.args[0].blob, {
    __worktodoBlob: true,
    mimeType: 'text/plain',
    base64: helloBase64,
  });
  assert.ok(created.blob instanceof Blob);
  assert.equal(created.blob.type, 'text/plain');
  assert.equal(await created.blob.text(), 'hello');

  const updated = await repositories.resources.update({ id: 'r1', type: 'file', blob }, 0);
  assert.deepEqual(calls[1].body.args[0].blob, {
    __worktodoBlob: true,
    mimeType: 'text/plain',
    base64: helloBase64,
  });
  assert.equal(calls[1].body.args[1], 0);
  assert.ok(updated.blob instanceof Blob);
  assert.equal(await updated.blob.text(), 'hello');

  const got = await repositories.resources.get('r1', { includeBlob: true });
  assert.deepEqual(calls[2].body.args, ['r1', { includeBlob: true }]);
  assert.ok(got.blob instanceof Blob);
  assert.equal(await got.blob.text(), 'hello');

  const listed = await repositories.resources.listForTask('t1');
  assert.deepEqual(calls[3].body.args, ['t1']);
  assert.equal(listed.length, 1);
  assert.ok(listed[0].blob instanceof Blob);
  assert.equal(await listed[0].blob.text(), 'hello');
});

test('非 Blob 资料字段原样传递', async () => {
  const { repositories } = createHarness(async () => success({
    id: 'r1', type: 'link', blob: null,
  }));
  const resource = await repositories.resources.get('r1');
  assert.equal(resource.blob, null);
});

test('分类迁移与标签删除只发送可序列化的 updatedAt', async () => {
  const { repositories, calls } = createHarness(async () => success([]));
  // 用 BigInt 和循环引用代替函数：若适配器泄漏整个 options，
  // JSON.stringify 会抛错，而不是像函数那样被静默丢弃。
  const circular = {};
  circular.self = circular;

  await repositories.tasks.deleteCategoryAndMoveTasks('c1', null, {
    updatedAt: NOW,
    big: 1n,
    circular,
  });
  assert.deepEqual(calls[0].body.args, ['c1', null, { updatedAt: NOW }]);

  await repositories.tags.deleteAndDetach('tag1', {
    updatedAt: NOW,
    big: 1n,
    circular,
  });
  assert.deepEqual(calls[1].body.args, ['tag1', { updatedAt: NOW }]);
});

test('适配器不暴露 exportAll 与 replaceAll', () => {
  const { repositories } = createHarness(async () => success(null));
  assert.equal(repositories.tasks.exportAll, undefined);
  assert.equal(repositories.tasks.replaceAll, undefined);
  assert.equal(repositories.templates.exportAll, undefined);
  assert.equal(repositories.resources.exportAll, undefined);
  assert.equal(repositories.resources.replaceAll, undefined);
});

test('countsForTasks 只发一次 HTTP 指令并返回对象', async () => {
  const { repositories, calls } = createHarness(async () => success({ t1: 2, t2: 1 }));
  assert.deepEqual(await repositories.resources.countsForTasks(), { t1: 2, t2: 1 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { repo: 'resources', method: 'countsForTasks', args: [] });
});
