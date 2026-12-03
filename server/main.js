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

function defaultWarn(message) {
  try { process.stderr.write(message); } catch {}
}

export function defaultDataDir() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'WorkTodo');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'WorkTodo');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'worktodo');
}

function openBrowserError(error, warn) {
  warn(`无法自动打开浏览器：${error?.message ?? error}\n`);
}

/**
 * 用系统命令打开浏览器。spawn 的失败是异步的 'error' 事件，缺少监听会直接终止
 * 进程；这里统一记录警告，不阻断服务器。spawn 同步抛错同样只记录。
 */
export function openBrowser(url, { spawnImpl = spawn, warn = defaultWarn } = {}) {
  try {
    const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
    const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawnImpl(command, args, { detached: true, stdio: 'ignore' });
    child.on('error', (error) => openBrowserError(error, warn));
    child.unref();
  } catch (error) {
    openBrowserError(error, warn);
  }
}

/**
 * 启动服务器并可测试地返回句柄：校验回环地址 → 创建数据目录 → 获取服务器锁 →
 * 打开数据库并装配应用 → 监听实际端口。任何失败路径都会关闭已创建的应用并释放锁。
 * 只由 serve() 负责打印 WORKTODO_LISTENING，便于测试直接使用 startServer。
 *
 * listen 成功后移除临时 error 监听，改装运行期监听：记录错误并关闭应用/释放锁，
 * 避免监听器悬挂或错误被静默吞掉。
 */
export async function startServer({ port = '4317', host = '127.0.0.1', dataDir, warn = defaultWarn } = {}) {
  if (!LOOPBACK_HOSTS.includes(host)) throw new Error('P1 只支持回环地址');

  const resolvedDataDir = dataDir ?? process.env.WORKTODO_DATA_DIR ?? defaultDataDir();
  mkdirSync(resolvedDataDir, { recursive: true });
  const lock = acquireServerLock(resolvedDataDir);
  let app;
  try {
    app = await createServerApp({ dataDir: resolvedDataDir });
    const server = app.instance.server;

    let closed = false;
    let runtimeErrorHandler = null;
    async function close() {
      if (closed) return;
      closed = true;
      if (runtimeErrorHandler !== null) server.removeListener('error', runtimeErrorHandler);
      try {
        await app.close();
      } finally {
        lock.release();
      }
    }

    await new Promise((resolve, reject) => {
      const onListenError = (error) => {
        server.removeListener('error', onListenError);
        reject(error);
      };
      server.once('error', onListenError);
      server.listen(Number(port), host === 'localhost' ? '127.0.0.1' : host, () => {
        server.removeListener('error', onListenError);
        resolve();
      });
    });

    const actualPort = server.address().port;
    const urlHost = host === '::1' ? '[::1]' : '127.0.0.1';
    const url = `http://${urlHost}:${actualPort}/`;

    runtimeErrorHandler = (error) => {
      warn(`WorkTodo 服务器错误：${error?.message ?? error}\n`);
      close().catch((closeError) => {
        warn(`WorkTodo 服务器关闭失败：${closeError?.message ?? closeError}\n`);
      });
    };
    server.on('error', runtimeErrorHandler);

    return { app, url, dataDir: resolvedDataDir, close };
  } catch (error) {
    await app?.close().catch(() => {});
    lock.release();
    throw error;
  }
}

/**
 * 等待任意停止条件：SIGINT/SIGTERM、外部 AbortSignal（测试/调用方）或内部
 * lifetime（stdout 写入失败）。所有条件只解析一次，并在解析时移除全部监听。
 */
function waitForStop(abortSignals) {
  return new Promise((resolve) => {
    let settled = false;
    const stop = () => {
      if (settled) return;
      settled = true;
      for (const signal of SIGNALS) process.removeListener(signal, stop);
      for (const controller of abortSignals) controller.removeEventListener('abort', stop);
      resolve();
    };
    for (const signal of SIGNALS) process.once(signal, stop);
    for (const controller of abortSignals) {
      if (controller.aborted) {
        stop();
        return;
      }
      controller.addEventListener('abort', stop, { once: true });
    }
  });
}

/**
 * 启动并保持运行，直到收到 SIGINT/SIGTERM、调用方中止或 stdout 写入失败。
 * 启动成功后的打印、打开浏览器与等待都放在 try/finally 内：任何失败路径（stdout
 * EPIPE、spawn 错误、等待中的异常）都会关闭 HTTP、SQLite 并释放服务器锁。
 * --open 失败只记录警告，不终止服务器。
 *
 * stdout / opener / warn / signal 可注入，便于测试而不依赖真实终端与信号。
 */
export async function serve({
  port = '4317',
  host = '127.0.0.1',
  dataDir,
  open = false,
  opener = openBrowser,
  signal,
  stdout = process.stdout,
  warn = defaultWarn,
} = {}) {
  const started = await startServer({ port, host, dataDir, warn });
  const lifetime = new AbortController();
  const onStdoutError = (error) => {
    warn(`WorkTodo 标准输出写入失败，正在关闭服务器：${error?.message ?? error}\n`);
    lifetime.abort();
  };

  try {
    stdout.on('error', onStdoutError);
    try {
      stdout.write(`WORKTODO_LISTENING ${started.url}\n`);
    } catch (error) {
      onStdoutError(error);
    }

    if (open && !lifetime.signal.aborted) {
      try {
        const opening = opener(started.url);
        if (opening !== null && typeof opening?.catch === 'function') {
          opening.catch((error) => openBrowserError(error, warn));
        }
      } catch (error) {
        openBrowserError(error, warn);
      }
    }

    await waitForStop([lifetime.signal, signal].filter(Boolean));
  } finally {
    try { stdout.removeListener('error', onStdoutError); } catch {}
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
