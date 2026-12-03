import assert from 'node:assert/strict';
import { request } from 'node:http';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { ValidationError } from '../../src/domain/errors.js';
import { toHttpError } from '../../server/http/errors.js';
import { createHttpServer } from '../../server/http/server.js';

const staticRoot = fileURLToPath(new URL('../../src/', import.meta.url));
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function requestUrl(url, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => { chunks.push(chunk); });
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body: buffer.toString('utf8'), buffer });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

// Sends the request target verbatim (no WHATWG URL dot-segment normalization),
// which is required to exercise the server-side traversal guard.
function requestRaw({ host, port, path, method = 'GET', headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = request({ host, port, path, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => { chunks.push(chunk); });
      res.on('end', () => {
        const buffer = Buffer.concat(chunks);
        resolve({ status: res.statusCode, headers: res.headers, body: buffer.toString('utf8'), buffer });
      });
    });
    req.on('error', reject);
    req.end(body);
  });
}

async function start({ commandHandler = async () => null, limits } = {}) {
  const instance = createHttpServer({
    repositories: {},
    version: '1.10.0',
    staticRoot,
    commandHandler,
    ...(limits === undefined ? {} : { limits }),
  });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const { port } = instance.server.address();
  return { instance, port, base: `http://127.0.0.1:${port}` };
}

function jsonHeaders(instance, extra = {}) {
  return {
    'content-type': 'application/json',
    'x-worktodo-token': instance.token,
    ...extra,
  };
}

function namedError(name, message) {
  const error = new Error(message);
  error.name = name;
  return error;
}

// 真实连接的对端地址总是 127.0.0.1，无法覆盖 IPv6 / IPv4-mapped / 外部地址；
// 这里用合成 request 事件直接驱动服务器回调，验证对端地址白名单。
function fakeResponse() {
  return {
    headersSent: false,
    statusCode: 0,
    headers: {},
    body: '',
    writeHead(status, headers) {
      this.statusCode = status;
      this.headers = headers;
      this.headersSent = true;
    },
    setHeader(name, value) { this.headers[name] = value; },
    once() {},
    end(body) { this.body = body ?? ''; },
    destroy() { this.destroyed = true; },
  };
}

async function emitFakeRequest(instance, remoteAddress, { method = 'GET', url = '/api/v1/config' } = {}) {
  const port = instance.server.address().port;
  const req = {
    method,
    url,
    headers: { host: `127.0.0.1:${port}` },
    socket: { remoteAddress },
  };
  const res = fakeResponse();
  instance.server.emit('request', req, res);
  await new Promise((resolve) => setImmediate(resolve));
  return res;
}

test('对端地址白名单：只接受回环连接，先于任何路由（含免令牌的 config）', async () => {
  const app = await start();
  try {
    for (const address of ['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1']) {
      const res = await emitFakeRequest(app.instance, address);
      assert.equal(res.statusCode, 200, `对端 ${address} 应被允许`);
      assert.equal(JSON.parse(res.body).token, app.instance.token);
    }

    for (const address of ['192.168.1.10', '203.0.113.9', '::2', '::ffff:192.168.1.10', undefined]) {
      const res = await emitFakeRequest(app.instance, address);
      assert.equal(res.statusCode, 403, `对端 ${String(address)} 应被拒绝`);
      const payload = JSON.parse(res.body);
      assert.equal(payload.error.code, 'FORBIDDEN');
      assert.equal(payload.error.message, '只接受回环连接');
      assert.equal(res.body.includes(app.instance.token), false);
    }
  } finally {
    await app.instance.close();
  }
});

test('配置下发版本、令牌、缓存与安全头，且令牌不在其他路由泄漏', async () => {
  const app = await start();
  try {
    const config = await requestUrl(`${app.base}/api/v1/config`);
    assert.equal(config.status, 200);
    assert.match(config.headers['content-type'], /^application\/json/);
    assert.equal(config.headers['cache-control'], 'no-store');
    assert.equal(config.headers['x-content-type-options'], 'nosniff');
    const payload = JSON.parse(config.body);
    assert.equal(payload.version, '1.10.0');
    assert.equal(payload.mode, 'web');
    assert.ok(payload.token.length > 20);

    const token = payload.token;
    assert.equal(token, app.instance.token);

    const page = await requestUrl(`${app.base}/dashboard/`);
    assert.equal(page.body.includes(token), false);

    const missingToken = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ repo: 'tasks', method: 'list', args: [] }),
    });
    assert.equal(missingToken.status, 401);
    assert.equal(missingToken.body.includes(token), false);

    const notFound = await requestUrl(`${app.base}/manifest.json`);
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.includes(token), false);

    const postConfig = await requestUrl(`${app.base}/api/v1/config`, { method: 'POST' });
    assert.equal(postConfig.status, 405);
    assert.equal(postConfig.body.includes(token), false);
  } finally {
    await app.instance.close();
  }
});

test('Host 头只允许回环地址及其实际端口', async () => {
  const app = await start();
  try {
    const allowed = [
      `127.0.0.1:${app.port}`,
      `localhost:${app.port}`,
      `[::1]:${app.port}`,
    ];
    for (const host of allowed) {
      const res = await requestUrl(`${app.base}/api/v1/config`, { headers: { Host: host } });
      assert.equal(res.status, 200, `Host ${host} 应被允许`);
    }

    const rejected = [
      'evil.example',
      `127.0.0.1:${app.port + 1}`,
      '127.0.0.1',
      `localhost:${app.port + 1}`,
    ];
    for (const host of rejected) {
      const res = await requestUrl(`${app.base}/api/v1/config`, { headers: { Host: host } });
      assert.equal(res.status, 403, `Host ${host} 应被拒绝`);
      assert.equal(JSON.parse(res.body).error.code, 'FORBIDDEN');
    }
  } finally {
    await app.instance.close();
  }
});

test('Origin 头允许缺省与回环来源，拒绝外部来源（配置与数据路由）', async () => {
  const app = await start();
  try {
    const absent = await requestUrl(`${app.base}/api/v1/config`);
    assert.equal(absent.status, 200);

    for (const origin of [
      `http://127.0.0.1:${app.port}`,
      `http://localhost:${app.port}`,
      `http://[::1]:${app.port}`,
    ]) {
      const res = await requestUrl(`${app.base}/api/v1/config`, { headers: { Origin: origin } });
      assert.equal(res.status, 200, `Origin ${origin} 应被允许`);
    }

    const configRejected = await requestUrl(`${app.base}/api/v1/config`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(configRejected.status, 403);
    assert.equal(JSON.parse(configRejected.body).error.code, 'FORBIDDEN');

    const body = JSON.stringify({ repo: 'tasks', method: 'list', args: [] });
    const dataRejected = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance, { Origin: 'http://evil.example' }),
      body,
    });
    assert.equal(dataRejected.status, 403);

    const dataAllowed = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance, { Origin: `http://localhost:${app.port}` }),
      body,
    });
    assert.equal(dataAllowed.status, 200);
  } finally {
    await app.instance.close();
  }
});

test('数据端点校验方法、令牌、内容类型与请求格式', async () => {
  const app = await start();
  try {
    const get = await requestUrl(`${app.base}/api/v1/data`);
    assert.equal(get.status, 405);

    const put = await requestUrl(`${app.base}/api/v1/data`, { method: 'PUT' });
    assert.equal(put.status, 405);

    const body = JSON.stringify({ repo: 'tasks', method: 'list', args: [] });

    const missing = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    assert.equal(missing.status, 401);

    const wrong = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-worktodo-token': 'wrong' },
      body,
    });
    assert.equal(wrong.status, 401);

    const wrongType = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', 'x-worktodo-token': app.instance.token },
      body,
    });
    assert.equal(wrongType.status, 415);

    const malformed = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: '{"repo":',
    });
    assert.equal(malformed.status, 400);
    assert.equal(JSON.parse(malformed.body).error.code, 'VALIDATION');

    for (const invalid of [
      {},
      { repo: 'tasks' },
      { repo: 'tasks', method: 'list' },
      { repo: 1, method: 'list', args: [] },
      { repo: 'tasks', method: 'list', args: {} },
    ]) {
      const res = await requestUrl(`${app.base}/api/v1/data`, {
        method: 'POST',
        headers: jsonHeaders(app.instance),
        body: JSON.stringify(invalid),
      });
      assert.equal(res.status, 400, `非法负载 ${JSON.stringify(invalid)} 应返回 400`);
    }
  } finally {
    await app.instance.close();
  }
});

test('数据端点调用 commandHandler，undefined 结果归一化为 null', async () => {
  const calls = [];
  const app = await start({
    commandHandler: async (command) => {
      calls.push(command);
      if (command.method === 'list') return { items: [] };
      return undefined;
    },
  });
  try {
    const list = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: JSON.stringify({ repo: 'tasks', method: 'list', args: [{ state: 'today' }] }),
    });
    assert.equal(list.status, 200);
    assert.deepEqual(JSON.parse(list.body), { ok: true, result: { items: [] } });

    const voidResult = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: JSON.stringify({ repo: 'tasks', method: 'update', args: [{ id: 't1' }] }),
    });
    assert.equal(voidResult.status, 200);
    assert.deepEqual(JSON.parse(voidResult.body), { ok: true, result: null });

    assert.deepEqual(calls, [
      { repo: 'tasks', method: 'list', args: [{ state: 'today' }] },
      { repo: 'tasks', method: 'update', args: [{ id: 't1' }] },
    ]);
  } finally {
    await app.instance.close();
  }
});

test('commandHandler 错误映射：ValidationError、BusyError、ConcurrentTransactionError', async () => {
  const scenarios = [
    {
      error: new ValidationError('标题不能为空'),
      status: 400,
      code: 'VALIDATION',
      message: '标题不能为空',
    },
    {
      error: namedError('BusyError', '数据库正忙，请稍后重试'),
      status: 503,
      code: 'BUSY',
      message: '数据库正忙，请稍后重试',
    },
    {
      error: namedError('ConcurrentTransactionError', '同一数据库连接上的事务必须串行执行'),
      status: 409,
      code: 'CONFLICT',
      message: '并发写入冲突，请重试',
    },
  ];

  for (const scenario of scenarios) {
    const app = await start({
      commandHandler: async () => { throw scenario.error; },
    });
    try {
      const res = await requestUrl(`${app.base}/api/v1/data`, {
        method: 'POST',
        headers: jsonHeaders(app.instance),
        body: JSON.stringify({ repo: 'tasks', method: 'list', args: [] }),
      });
      assert.equal(res.status, scenario.status);
      const payload = JSON.parse(res.body);
      assert.equal(payload.ok, false);
      assert.equal(payload.error.code, scenario.code);
      assert.equal(payload.error.message, scenario.message);
    } finally {
      await app.instance.close();
    }
  }
});

test('toHttpError 映射领域错误、忙错误与未知错误', () => {
  assert.deepEqual(toHttpError(new ValidationError('bad')), {
    status: 400,
    body: {
      ok: false,
      error: { name: 'ValidationError', code: 'VALIDATION', message: 'bad', taskId: undefined, entityId: undefined, entityType: undefined },
    },
  });

  const busy = toHttpError(namedError('BusyError', '数据库正忙，请稍后重试'));
  assert.equal(busy.status, 503);
  assert.equal(busy.body.error.code, 'BUSY');
  assert.equal(busy.body.error.message, '数据库正忙，请稍后重试');

  const concurrent = toHttpError(namedError('ConcurrentTransactionError', '同一数据库连接上的事务必须串行执行'));
  assert.equal(concurrent.status, 409);
  assert.equal(concurrent.body.error.code, 'CONFLICT');
  assert.equal(concurrent.body.error.message, '并发写入冲突，请重试');

  const unknown = toHttpError(new Error('数据库路径 C:\\secret'));
  assert.equal(unknown.status, 500);
  assert.equal(unknown.body.error.code, 'INTERNAL');
  assert.equal(unknown.body.error.message, '服务器内部错误');

  const tooLarge = new Error('请求体过大');
  tooLarge.status = 413;
  const mapped = toHttpError(tooLarge);
  assert.equal(mapped.status, 413);
  assert.equal(mapped.body.error.code, 'TOO_LARGE');
});

test('请求体上限：非资料负载超过 1MB 拒绝，带资料标记的负载放宽到 32MB', async () => {
  const seen = [];
  const app = await start({
    commandHandler: async (command) => {
      seen.push(command);
      return null;
    },
  });
  try {
    const plain = JSON.stringify({
      repo: 'tasks',
      method: 'list',
      args: [],
      padding: 'x'.repeat(1024 * 1024 + 64),
    });
    const rejected = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: plain,
    });
    assert.equal(rejected.status, 413);
    assert.equal(JSON.parse(rejected.body).error.code, 'TOO_LARGE');
    assert.equal(seen.length, 0);

    const blob = {
      __worktodoBlob: true,
      mimeType: 'application/octet-stream',
      base64: 'A'.repeat(1024 * 1024),
    };
    const largeBlobBody = JSON.stringify({
      repo: 'resources',
      method: 'create',
      args: [{ title: 'big', blob }],
    });
    assert.ok(Buffer.byteLength(largeBlobBody) > 1024 * 1024);
    const accepted = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: largeBlobBody,
    });
    assert.equal(accepted.status, 200);
    assert.equal(seen.at(-1).args[0].blob instanceof Blob, true);
  } finally {
    await app.instance.close();
  }
});

test('体积上限可注入：1MB 非资料与 32MB 总上限的边界用小负载验证', async () => {
  const seen = [];
  const app = await start({
    commandHandler: async (command) => {
      seen.push(command);
      return null;
    },
    limits: { jsonBodyLimit: 128, bodyLimit: 512 },
  });
  try {
    const plain = JSON.stringify({
      repo: 'tasks',
      method: 'list',
      args: [],
      padding: 'x'.repeat(200),
    });
    assert.ok(Buffer.byteLength(plain) > 128);
    const nonBlob = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: plain,
    });
    assert.equal(nonBlob.status, 413);
    assert.equal(JSON.parse(nonBlob.body).error.code, 'TOO_LARGE');
    assert.equal(seen.length, 0);

    const smallBlobBody = JSON.stringify({
      repo: 'resources',
      method: 'create',
      args: [{ blob: { __worktodoBlob: true, mimeType: 'text/plain', base64: 'A'.repeat(150) } }],
    });
    assert.ok(Buffer.byteLength(smallBlobBody) > 128);
    assert.ok(Buffer.byteLength(smallBlobBody) < 512);
    const blobAllowed = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: smallBlobBody,
    });
    assert.equal(blobAllowed.status, 200);

    const bigBlobBody = JSON.stringify({
      repo: 'resources',
      method: 'create',
      args: [{ blob: { __worktodoBlob: true, mimeType: 'text/plain', base64: 'A'.repeat(800) } }],
    });
    assert.ok(Buffer.byteLength(bigBlobBody) > 512);
    const overTotal = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: bigBlobBody,
    });
    assert.equal(overTotal.status, 413);
    assert.equal(JSON.parse(overTotal.body).error.code, 'TOO_LARGE');
  } finally {
    await app.instance.close();
  }
});

test('资料 Blob 在参数与结果中按约定编解码', async () => {
  const seen = [];
  const app = await start({
    commandHandler: async (command) => {
      seen.push(command);
      if (command.method === 'get') {
        return { id: 'r1', blob: new Blob(['hello'], { type: 'text/plain' }) };
      }
      return null;
    },
  });
  try {
    const create = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: JSON.stringify({
        repo: 'resources',
        method: 'create',
        args: [{
          title: 'note',
          blob: {
            __worktodoBlob: true,
            mimeType: 'text/plain',
            base64: Buffer.from('hello').toString('base64'),
          },
        }],
      }),
    });
    assert.equal(create.status, 200);
    const received = seen[0].args[0].blob;
    assert.equal(received instanceof Blob, true);
    assert.equal(received.type, 'text/plain');
    assert.equal(await received.text(), 'hello');

    const get = await requestUrl(`${app.base}/api/v1/data`, {
      method: 'POST',
      headers: jsonHeaders(app.instance),
      body: JSON.stringify({ repo: 'resources', method: 'get', args: ['r1'] }),
    });
    assert.equal(get.status, 200);
    const result = JSON.parse(get.body).result;
    assert.deepEqual(result.blob, {
      __worktodoBlob: true,
      mimeType: 'text/plain',
      base64: Buffer.from('hello').toString('base64'),
    });
  } finally {
    await app.instance.close();
  }
});

test('静态资源：重定向、MIME、缓存、CSP、404 与路径穿越防护', async () => {
  const app = await start();
  try {
    const root = await requestUrl(`${app.base}/`);
    assert.equal(root.status, 302);
    assert.equal(root.headers.location, '/dashboard/');

    const page = await requestUrl(`${app.base}/dashboard/`);
    assert.equal(page.status, 200);
    assert.match(page.headers['content-type'], /^text\/html; charset=utf-8/);
    assert.equal(page.headers['content-security-policy'], CSP);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.equal(page.headers['x-content-type-options'], 'nosniff');
    assert.equal(page.headers['content-security-policy'].includes("'unsafe-inline'"), false);
    assert.equal(page.headers['content-security-policy'].includes("'unsafe-eval'"), false);

    const script = await requestUrl(`${app.base}/dashboard/app.js`);
    assert.equal(script.status, 200);
    assert.equal(script.headers['content-type'], 'text/javascript; charset=utf-8');
    assert.equal(script.headers['cache-control'], 'no-cache');
    assert.equal(script.headers['content-security-policy'], CSP);
    assert.ok(script.body.length > 0);

    const unknownPrefix = await requestUrl(`${app.base}/manifest.json`);
    assert.equal(unknownPrefix.status, 404);

    const rawTraversal = await requestRaw({
      host: '127.0.0.1',
      port: app.port,
      path: '/dashboard/../manifest.json',
    });
    assert.equal(rawTraversal.status, 404);

    const encodedTraversal = await requestRaw({
      host: '127.0.0.1',
      port: app.port,
      path: '/dashboard/%2e%2e/manifest.json',
    });
    assert.equal(encodedTraversal.status, 404);

    const encodedSlashTraversal = await requestRaw({
      host: '127.0.0.1',
      port: app.port,
      path: '/dashboard/..%2fmanifest.json',
    });
    assert.equal(encodedSlashTraversal.status, 404);

    const nullByte = await requestRaw({
      host: '127.0.0.1',
      port: app.port,
      path: '/dashboard/app.js%00.png',
    });
    assert.equal(nullByte.status, 404);
  } finally {
    await app.instance.close();
  }
});

test('HEAD 返回头部但不返回正文，非 GET/HEAD 的静态请求返回 405', async () => {
  const app = await start();
  try {
    const head = await requestUrl(`${app.base}/dashboard/app.js`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.body, '');
    assert.ok(Number(head.headers['content-length']) > 0);
    assert.equal(head.headers['content-security-policy'], CSP);

    const post = await requestUrl(`${app.base}/dashboard/app.js`, { method: 'POST' });
    assert.equal(post.status, 405);

    const put = await requestUrl(`${app.base}/styles/tokens.css`, { method: 'PUT' });
    assert.equal(put.status, 405);
  } finally {
    await app.instance.close();
  }
});

test('close() 关闭监听并停止接受新连接', async () => {
  const app = await start();
  await app.instance.close();

  await assert.rejects(
    () => requestUrl(`${app.base}/api/v1/config`),
    (error) => error.code === 'ECONNREFUSED' || error.code === 'ECONNRESET',
  );
});
