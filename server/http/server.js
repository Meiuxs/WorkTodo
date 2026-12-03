import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { toHttpError } from './errors.js';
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
        reject(error);
        req.destroy();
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

function hostAllowed(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

function originAllowed(origin, port) {
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}` || origin === `http://[::1]:${port}`;
}

export function createHttpServer({ repositories, version, staticRoot, commandHandler }) {
  const token = randomBytes(32).toString('base64url');
  const rootDir = path.resolve(staticRoot);
  const rootPrefix = rootDir + path.sep;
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

    const raw = await readBody(req, BODY_LIMIT);
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      json(res, 400, errorBody('VALIDATION', '请求体不是合法 JSON'));
      return;
    }
    if (!BLOB_MARKER.test(raw) && Buffer.byteLength(raw) > JSON_BODY_LIMIT) {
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
