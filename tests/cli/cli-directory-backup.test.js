import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runCli } from '../../cli/main.js';

function capture() {
  const out = { stdout: '', stderr: '' };
  return {
    out,
    io: {
      stdout: { write: (value) => { out.stdout += value; } },
      stderr: { write: (value) => { out.stderr += value; } },
    },
  };
}

test('export --dir 导出目录，import 目录需 --replace 才能导入', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-dir-'));
  const sourceDataDir = path.join(root, 'source-data');
  const destinationDataDir = path.join(root, 'destination-data');
  const backupDir = path.join(root, 'backup-dir');
  try {
    const { out, io } = capture();
    assert.equal(await runCli(['add', '目录任务一', '--data-dir', sourceDataDir], io), 0);
    assert.equal(await runCli(['add', '目录任务二', '--data-dir', sourceDataDir], io), 0);

    out.stdout = '';
    assert.equal(await runCli(
      ['export', '--dir', backupDir, '--json', '--data-dir', sourceDataDir],
      io,
    ), 0);
    const exported = JSON.parse(out.stdout);
    assert.equal(exported.dir, backupDir);
    assert.equal(exported.taskCount, 2);
    assert.equal(exported.fileCount, 0);

    out.stdout = '';
    assert.equal(await runCli(
      ['import', backupDir, '--json', '--data-dir', destinationDataDir],
      io,
    ), 3);
    assert.match(out.stderr, /--replace/);

    out.stdout = '';
    assert.equal(await runCli(
      ['import', backupDir, '--replace', '--json', '--data-dir', destinationDataDir],
      io,
    ), 0);
    const imported = JSON.parse(out.stdout);
    assert.equal(imported.taskCount, 2);
    assert.deepEqual(imported.missingBlobs, []);

    out.stdout = '';
    assert.equal(await runCli(
      ['list', 'all', '--json', '--data-dir', destinationDataDir],
      io,
    ), 0);
    assert.equal(JSON.parse(out.stdout).length, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
