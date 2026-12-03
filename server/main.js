#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { createServerApp } from './app.js';
import { acquireServerLock } from './storage/sqlite/lock.js';

const LOOPBACK_HOSTS = ['127.0.0.1', 'localhost', '::1'];
const SIGNALS = ['SIGINT', 'SIGTERM'];
const USAGE = '用法：worktodo serve [--port 4317] [--host 127.0.0.1] [--data-dir <path>]\n';

export function defaultDataDir() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'WorkTodo');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'WorkTodo');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'worktodo');
}

/**
 * 启动服务器并可测试地返回句柄：校验回环地址 → 创建数据目录 → 获取服务器锁 →
 * 打开数据库并装配应用 → 监听实际端口。任何失败路径都会关闭已创建的应用并释放锁。
 * 只由 serve() 负责打印 WORKTODO_LISTENING，便于测试直接使用 startServer。
 */
export async function startServer({ port = '4317', host = '127.0.0.1', dataDir } = {}) {
  if (!LOOPBACK_HOSTS.includes(host)) throw new Error('P1 只支持回环地址');

  const resolvedDataDir = dataDir ?? process.env.WORKTODO_DATA_DIR ?? defaultDataDir();
  mkdirSync(resolvedDataDir, { recursive: true });
  const lock = acquireServerLock(resolvedDataDir);
  let app;
  try {
    app = await createServerApp({ dataDir: resolvedDataDir });
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(Number(port), host === 'localhost' ? '127.0.0.1' : host, resolve);
    });
    const actualPort = app.instance.server.address().port;
    const urlHost = host === '::1' ? '[::1]' : '127.0.0.1';
    const url = `http://${urlHost}:${actualPort}/`;

    let closed = false;
    return {
      app,
      url,
      dataDir: resolvedDataDir,
      close: async () => {
        if (closed) return;
        closed = true;
        try {
          await app.close();
        } finally {
          lock.release();
        }
      },
    };
  } catch (error) {
    await app?.close().catch(() => {});
    lock.release();
    throw error;
  }
}

function openBrowser(url) {
  const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
}

/**
 * 启动并保持运行，直到收到 SIGINT/SIGTERM。信号处理只负责结束等待，真正的
 * 关闭（HTTP + SQLite + 锁）统一在 finally 中完成，保证所有退出路径都释放资源。
 */
export async function serve({ port = '4317', host = '127.0.0.1', dataDir, open = false } = {}) {
  const started = await startServer({ port, host, dataDir });
  process.stdout.write(`WORKTODO_LISTENING ${started.url}\n`);
  if (open) openBrowser(started.url);

  try {
    await new Promise((resolve) => {
      const stop = () => {
        for (const signal of SIGNALS) process.removeListener(signal, stop);
        resolve();
      };
      for (const signal of SIGNALS) process.once(signal, stop);
    });
  } finally {
    await started.close();
  }
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'serve') {
    try {
      const { values } = parseArgs({
        args: rest,
        options: {
          port: { type: 'string', default: '4317' },
          host: { type: 'string', default: '127.0.0.1' },
          'data-dir': { type: 'string' },
          open: { type: 'boolean', default: false },
        },
      });
      await serve({
        port: values.port,
        host: values.host,
        dataDir: values['data-dir'],
        open: values.open,
      });
    } catch (error) {
      process.stderr.write(`${error.message}\n`);
      process.exitCode = 1;
    }
  } else {
    process.stderr.write(USAGE);
    process.exitCode = 2;
  }
}
