import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import test from 'node:test';

import { parseDataDirArg, startMcpServer } from '../../mcp/main.js';

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } },
};

function collectLines(chunks) {
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/).filter((line) => line !== '');
}

test('startMcpServer 从输入流读取两行并输出两行合法 JSON', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-mcp-server-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(chunk));

  const done = startMcpServer({ dataDir, version: '1.11.0', input, output, log: () => {} });
  input.write(`${JSON.stringify(INITIALIZE)}\n`);
  input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
  input.end();
  await done;

  const lines = collectLines(chunks);
  assert.equal(lines.length, 2);
  const messages = lines.map((line) => JSON.parse(line));
  assert.deepEqual(messages[0].result.serverInfo, { name: 'worktodo', version: '1.11.0' });
  assert.equal(messages[0].id, 1);
  assert.equal(messages[0].result.protocolVersion, '2025-06-18');
  assert.equal(messages[1].id, 2);
  assert.equal(messages[1].result.tools.length, 21);
  assert.ok(messages[1].result.tools.some((tool) => tool.name === 'list_today'));
});

test('startMcpServer 忽略空行并对非法 JSON 返回 -32700', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-mcp-server-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));

  const input = new PassThrough();
  const output = new PassThrough();
  const chunks = [];
  output.on('data', (chunk) => chunks.push(chunk));

  const done = startMcpServer({ dataDir, version: '1.11.0', input, output, log: () => {} });
  input.write('\n');
  input.write('{ not json\n');
  input.end();
  await done;

  const messages = collectLines(chunks).map((line) => JSON.parse(line));
  assert.equal(messages.length, 1);
  assert.equal(messages[0].error.code, -32700);
  assert.equal(messages[0].id, null);
});

test('parseDataDirArg 支持空格与等号两种形式', () => {
  assert.deepEqual(parseDataDirArg(['--data-dir', 'C:/tmp/worktodo']), { ok: true, dataDir: 'C:/tmp/worktodo' });
  assert.deepEqual(parseDataDirArg(['--data-dir=C:/tmp/worktodo']), { ok: true, dataDir: 'C:/tmp/worktodo' });
  assert.deepEqual(parseDataDirArg([]), { ok: true, dataDir: undefined });
});

test('parseDataDirArg 缺值或值为选项时报告错误且不返回目录', () => {
  for (const argv of [['--data-dir'], ['--data-dir', '--json'], ['--data-dir='], ['--data-dir=-x']]) {
    const warnings = [];
    assert.deepEqual(parseDataDirArg(argv, (line) => warnings.push(line)), { ok: false, dataDir: undefined });
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /--data-dir/);
  }
});
