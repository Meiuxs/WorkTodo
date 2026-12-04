import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const repoRoot = path.resolve(import.meta.dirname, '../..');

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'stdio-test', version: '1' } },
};

function runStdio(entryArgs, dataDir) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [...entryArgs, '--data-dir', dataDir], { cwd: repoRoot });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`stdio 子进程超时：${entryArgs.join(' ')}`));
    }, 10_000);
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.stdin.on('error', () => {});
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    // 用 close 而不是 exit 结算：确保 stdout/stderr 已全部收到。
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.write(`${JSON.stringify(INITIALIZE)}\n`);
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    child.stdin.end();
  });
}

function assertProtocolOutput(stdout) {
  assert.equal(stdout.includes('undefined'), false);
  const lines = stdout.split(/\r?\n/).filter((line) => line !== '');
  assert.equal(lines.length, 2);
  const messages = lines.map((line) => JSON.parse(line));
  for (const message of messages) assert.equal(message.jsonrpc, '2.0');
  assert.equal(messages[0].id, 1);
  assert.equal(messages[0].result.protocolVersion, '2025-11-25');
  assert.deepEqual(messages[0].result.capabilities, { tools: { listChanged: false } });
  assert.equal(messages[1].id, 2);
  assert.equal(messages[1].result.tools.length, 21);
  assert.ok(messages[1].result.tools.some((tool) => tool.name === 'list_today'));
}

test('node mcp/main.js 通过 stdio 输出两行合法 JSON 并以 0 退出', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-mcp-stdio-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { code, stdout } = await runStdio(['mcp/main.js'], dataDir);
  assert.equal(code, 0);
  assertProtocolOutput(stdout);
});

test('node cli/main.js mcp 通过 stdio 输出两行合法 JSON 并以 0 退出', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-mcp-stdio-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const { code, stdout } = await runStdio(['cli/main.js', 'mcp'], dataDir);
  assert.equal(code, 0);
  assertProtocolOutput(stdout);
});
