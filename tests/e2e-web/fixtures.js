import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const projectRoot = path.resolve(import.meta.dirname, '../..');
const LISTENING_PATTERN = /WORKTODO_LISTENING (http:\/\/127\.0\.0\.1:\d+\/)/;
const STARTUP_TIMEOUT = 15_000;
const EXIT_TIMEOUT = 5_000;

async function removeDirectory(directory) {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
}

/* 等待子进程退出；已经退出时立即返回，不新增监听，也不留悬挂定时器。
   Windows 上 child.kill('SIGTERM') 由 libuv 映射为 TerminateProcess，子进程不会
   执行 server/main.js 里的 SIGTERM 处理；端口与数据目录都是本用例私有的，强制
   结束不影响其他用例，随后仍会等待 exit 并清理目录。 */
function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.removeListener('exit', onExit);
      resolve(false);
    }, timeoutMs);
    function onExit() {
      clearTimeout(timer);
      resolve(true);
    }
    child.once('exit', onExit);
  });
}

async function stopServer({ child, dataDir }) {
  if (child.exitCode === null && child.signalCode === null) {
    child.kill('SIGTERM');
    if (!(await waitForExit(child, EXIT_TIMEOUT))) {
      child.kill('SIGKILL');
      await waitForExit(child, EXIT_TIMEOUT);
    }
  }
  await removeDirectory(dataDir);
}

async function startServer() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-web-'));
  const child = spawn(process.execPath, ['server/main.js', 'serve', '--port', '0', '--data-dir', dataDir], {
    cwd: projectRoot,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  try {
    const url = await new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        child.stdout.removeListener('data', onStdout);
        child.removeListener('exit', onExit);
        child.removeListener('error', onError);
      };
      const finish = (fn, value) => {
        cleanup();
        fn(value);
      };
      const timer = setTimeout(() => {
        finish(reject, new Error(`server 启动超时：${stdout}${stderr}`));
      }, STARTUP_TIMEOUT);
      const onStdout = (chunk) => {
        stdout += chunk;
        const match = stdout.match(LISTENING_PATTERN);
        if (match !== null) finish(resolve, match[1]);
      };
      const onExit = (code) => finish(reject, new Error(`server 退出：${code}\n${stdout}${stderr}`));
      const onError = (error) => finish(reject, error);

      child.stdout.on('data', onStdout);
      child.once('exit', onExit);
      child.once('error', onError);

      // stdout 里可能已经有启动行（数据在监听器挂载前抵达）：立即检查一次。
      const early = stdout.match(LISTENING_PATTERN);
      if (early !== null) finish(resolve, early[1]);
    });
    return { child, dataDir, url };
  } catch (error) {
    child.kill('SIGKILL');
    await waitForExit(child, EXIT_TIMEOUT);
    await removeDirectory(dataDir);
    throw error;
  }
}

export const test = base.extend({
  webApp: async ({}, use) => {
    const app = await startServer();
    try {
      await use(app);
    } finally {
      // 用例失败时 finally 仍然执行：先杀服务器再删临时目录。
      await stopServer(app);
    }
  },
});

export { expect };
