import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../..');

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['cli/main.js', ...args], { cwd: repoRoot });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('exit', (code) => resolve({ code, stdout }));
  });
}

test('两个 CLI 同时完成同一任务时一方冲突且数据完好', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-race-'));
  try {
    const created = await run(['add', '并发任务', '--date', 'today', '--json', '--data-dir', dataDir]);
    const id = JSON.parse(created.stdout).task.id;
    const args = ['done', id.slice(0, 8), '--expect-revision', '0', '--json', '--data-dir', dataDir];
    const [left, right] = await Promise.all([run(args), run(args)]);
    assert.deepEqual([left.code, right.code].sort(), [0, 4]);
    const shown = await run(['show', id.slice(0, 8), '--json', '--data-dir', dataDir]);
    assert.equal(JSON.parse(shown.stdout).task.lifecycle, 'completed');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
