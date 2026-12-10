import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { toHttpError } from './errors.js';
import { ValidationError } from '../../src/domain/errors.js';
import { decodeCommandArgs, encodeCommandResult } from './blob.js';

const STATIC_PREFIXES = ['/dashboard/', '/domain/', '/services/', '/shared/', '/styles/', '/data/', '/web/'];
const MIME = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const JSON_BODY_LIMIT = 1024 * 1024;
const BODY_LIMIT = 32 * 1024 * 1024;
// 请求体以原始文本扫描资料标记，避免为 32MB 级的 base64 负载重复解析。
const BLOB_MARKER = /"__worktodoBlob"\s*:\s*true/;
const STATIC_MISSING_CODES = new Set(['ENOENT', 'EISDIR', 'ENOTDIR']);
// 仅接受回环对端，避免以后被误绑定到非回环地址时，远端伪造 Host 读取 config 中的令牌。
const LOOPBACK_PEERS = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1', '::ffff:7f00:1']);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers });
  res.end(body);
}

function json(res, status, value, headers = {}) {
  send(res, status, JSON.stringify(value), {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
}

function errorBody(code, message) {
  return { ok: false, error: { code, message } };
}

function staticError(res, status) {
  send(res, status, 'Not found', {
    'Content-Security-Policy': CSP,
    'Cache-Control': 'no-store',
  });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (chunk) => {
      if (settled) return;
      size += chunk.length;
      if (size > limit) {
        settled = true;
        const error = new Error('请求体过大');
        error.status = 413;
        // 先暂停读取交由外层写 413，响应刷出后再销毁连接；
        // 不在流内部 destroy，避免响应写到已销毁的 socket 上。
        req.pause();
        reject(error);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(chunks).toString('utf8'));
    });
    req.on('error', (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    });
  });
}

function peerAllowed(address) {
  return typeof address === 'string' && LOOPBACK_PEERS.has(address);
}

function hostAllowed(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

function originAllowed(origin, port) {
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}` || origin === `http://[::1]:${port}`;
}

export function createHttpServer({ repositories, version, staticRoot, commandHandler, backupHandler, aiHandler = null, aiModelsHandler = null, limits = {} }) {
  const token = randomBytes(32).toString('base64url');
  const rootDir = path.resolve(staticRoot);
  const rootPrefix = rootDir + path.sep;
  const jsonBodyLimit = limits.jsonBodyLimit ?? JSON_BODY_LIMIT;
  const bodyLimit = limits.bodyLimit ?? BODY_LIMIT;
  let listeningPort = null;

  async function handleCommand(req, res) {
    if (req.method !== 'POST') {
      json(res, 405, errorBody('METHOD', '只支持 POST'));
      return;
    }
    if (req.headers['x-worktodo-token'] !== token) {
      json(res, 401, errorBody('UNAUTHORIZED', '令牌无效'));
      return;
    }
    if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
      json(res, 415, errorBody('CONTENT_TYPE', '需要 application/json'));
      return;
    }

    const raw = await readBody(req, bodyLimit);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      json(res, 400, errorBody('VALIDATION', '请求体不是合法 JSON'));
      return;
    }
    if (!BLOB_MARKER.test(raw) && Buffer.byteLength(raw) > jsonBodyLimit) {
      json(res, 413, errorBody('TOO_LARGE', '不含资料副本的请求不能超过 1MB'));
      return;
    }
    if (typeof body?.repo !== 'string' || typeof body?.method !== 'string' || !Array.isArray(body?.args)) {
      json(res, 400, errorBody('VALIDATION', '请求格式错误'));
      return;
    }

    const args = decodeCommandArgs(body.repo, body.method, body.args);
    const result = await commandHandler({ repo: body.repo, method: body.method, args });
    const payload = result === undefined ? null : await encodeCommandResult(body.repo, body.method, result);
    json(res, 200, { ok: true, result: payload });
  }

  async function serveStatic(req, res, pathname) {
    if (!STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
      staticError(res, 404);
      return;
    }
    const relative = pathname === '/dashboard/' ? 'dashboard/index.html' : pathname.slice(1);
    if (relative.includes('..') || relative.includes('\0')) {
      staticError(res, 404);
      return;
    }
    const file = path.resolve(rootDir, relative);
    if (!file.startsWith(rootPrefix)) {
      staticError(res, 404);
      return;
    }

    let data;
    try {
      data = await readFile(file);
    } catch (error) {
      if (STATIC_MISSING_CODES.has(error?.code)) {
        staticError(res, 404);
        return;
      }
      throw error;
    }

    const type = MIME.get(path.extname(file).toLowerCase()) ?? 'application/octet-stream';
    const cache = file.endsWith('.html') ? 'no-store' : 'no-cache';
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Length': data.length,
      'Cache-Control': cache,
      'Content-Security-Policy': CSP,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    });
    res.end(req.method === 'HEAD' ? undefined : data);
  }

  const server = createServer(async (req, res) => {
    try {
      if (!peerAllowed(req.socket?.remoteAddress)) {
        json(res, 403, errorBody('FORBIDDEN', '只接受回环连接'));
        return;
      }
      const port = listeningPort ?? server.address()?.port;
      const host = req.headers.host ?? '';
      if (!hostAllowed(host, port)) {
        json(res, 403, errorBody('FORBIDDEN', 'Host 不被允许'));
        return;
      }
      const origin = req.headers.origin;
      if (origin !== undefined && !originAllowed(origin, port)) {
        json(res, 403, errorBody('FORBIDDEN', 'Origin 不被允许'));
        return;
      }

      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        json(res, 400, errorBody('VALIDATION', '请求路径无效'));
        return;
      }

      if (pathname === '/') {
        send(res, 302, '', { Location: '/dashboard/', 'Cache-Control': 'no-store' });
        return;
      }
      if (pathname === '/api/v1/config') {
        if (req.method !== 'GET') {
          json(res, 405, errorBody('METHOD', '只支持 GET'));
          return;
        }
        json(res, 200, { version, token, mode: 'web' });
        return;
      }
      if (pathname === '/api/v1/data') {
        await handleCommand(req, res);
        return;
      }
      // 备份路由必须位于通用 GET/HEAD 拦截之前，否则 POST 会先被 405 拒绝。
      if (pathname === '/api/v1/backup/export') {
        if (req.method !== 'GET') {
          json(res, 405, errorBody('METHOD', '只支持 GET'));
          return;
        }
        if (req.headers['x-worktodo-token'] !== token) {
          json(res, 401, errorBody('UNAUTHORIZED', '令牌无效'));
          return;
        }
        const payload = await backupHandler('export');
        res.writeHead(200, {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Disposition': 'attachment; filename="worktodo-backup.json"',
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        });
        res.end(payload);
        return;
      }
      if (pathname === '/api/v1/ai/summary') {
        if (req.method !== 'POST') {
          json(res, 405, errorBody('METHOD', '只支持 POST'));
          return;
        }
        if (req.headers['x-worktodo-token'] !== token) {
          json(res, 401, errorBody('UNAUTHORIZED', '令牌无效'));
          return;
        }
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
          json(res, 415, errorBody('CONTENT_TYPE', '需要 application/json'));
          return;
        }
        if (aiHandler === null) {
          json(res, 503, errorBody('AI_DISABLED', '当前服务器没有启用 AI 代理'));
          return;
        }
        const raw = await readBody(req, jsonBodyLimit);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          json(res, 400, errorBody('VALIDATION', '请求体不是合法 JSON'));
          return;
        }
        if (!Array.isArray(body?.messages) || body.messages.length === 0 || body.messages.length > 8) {
          throw new ValidationError('AI 消息格式错误');
        }
        let totalLength = 0;
        const messages = body.messages.map((message) => {
          if (
            message === null
            || typeof message !== 'object'
            || !['system', 'user', 'assistant'].includes(message.role)
            || typeof message.content !== 'string'
          ) {
            throw new ValidationError('AI 消息格式错误');
          }
          totalLength += message.content.length;
          return { role: message.role, content: message.content };
        });
        if (totalLength > 60_000) throw new ValidationError('AI 消息过长');
        const result = await aiHandler({ messages });
        json(res, 200, { ok: true, result: result ?? null });
        return;
      }
      if (pathname === '/api/v1/ai/models') {
        if (req.method !== 'POST') {
          json(res, 405, errorBody('METHOD', '只支持 POST'));
          return;
        }
        if (req.headers['x-worktodo-token'] !== token) {
          json(res, 401, errorBody('UNAUTHORIZED', '令牌无效'));
          return;
        }
        if (aiModelsHandler === null) {
          json(res, 503, errorBody('AI_DISABLED', '当前服务器没有启用 AI 代理'));
          return;
        }
        const result = await aiModelsHandler();
        json(res, 200, { ok: true, result: result ?? { models: [] } });
        return;
      }
      if (pathname.startsWith('/api/v1/backup/')) {
        const action = pathname.slice('/api/v1/backup/'.length);
        if (!['preview', 'import', 'clear'].includes(action)) {
          json(res, 404, errorBody('NOT_FOUND', '未知备份操作'));
          return;
        }
        if (req.method !== 'POST') {
          json(res, 405, errorBody('METHOD', '只支持 POST'));
          return;
        }
        if (req.headers['x-worktodo-token'] !== token) {
          json(res, 401, errorBody('UNAUTHORIZED', '令牌无效'));
          return;
        }
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
          json(res, 415, errorBody('CONTENT_TYPE', '需要 application/json'));
          return;
        }
        const raw = await readBody(req, bodyLimit);
        let body;
        try {
          body = JSON.parse(raw);
        } catch {
          json(res, 400, errorBody('VALIDATION', '请求体不是合法 JSON'));
          return;
        }
        const result = await backupHandler(action, body);
        json(res, 200, { ok: true, result: result ?? null });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, errorBody('METHOD', '只支持 GET/HEAD'));
        return;
      }
      await serveStatic(req, res, pathname);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      const mapped = toHttpError(error);
      if (mapped.status === 413) {
        // 请求体未被读完：先让 413 响应刷出，再销毁连接，避免半开连接悬挂。
        res.setHeader('Connection', 'close');
        json(res, mapped.status, mapped.body);
        if (req.complete !== true) {
          res.once('finish', () => { req.destroy(); });
        }
        return;
      }
      json(res, mapped.status, mapped.body);
    }
  });

  server.on('listening', () => { listeningPort = server.address()?.port ?? null; });

  return {
    server,
    token,
    url: null,
    close: () => new Promise((resolve, reject) => {
      if (!server.listening) {
        resolve();
        return;
      }
      server.close((error) => {
        if (error) reject(error);
        else resolve();
      });
      server.closeIdleConnections();
    }),
  };
}
