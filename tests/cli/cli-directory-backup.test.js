import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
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
    assert.equal(exported.resourceCopyWarnings, 0);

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

test('目录备份的缺失路径以 ValidationError 退出 3', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-dir-'));
  const dataDir = path.join(root, 'data');
  const emptyBackupDir = path.join(root, 'empty-backup-dir');
  try {
    await mkdir(emptyBackupDir);

    const missingSource = capture();
    assert.equal(await runCli(
      ['import', path.join(root, 'no-such-path'), '--json', '--data-dir', dataDir],
      missingSource.io,
    ), 3);
    assert.match(missingSource.out.stderr, /备份文件或目录不存在/);

    const missingBackupFile = capture();
    assert.equal(await runCli(
      ['import', emptyBackupDir, '--replace', '--json', '--data-dir', dataDir],
      missingBackupFile.io,
    ), 3);
    assert.match(missingBackupFile.out.stderr, /备份目录缺少 backup\.json/);

    const missingParent = capture();
    assert.equal(await runCli(
      ['export', '--dir', path.join(root, 'no-such-parent', 'backup-dir'), '--json', '--data-dir', dataDir],
      missingParent.io,
    ), 3);
    assert.match(missingParent.out.stderr, /目标目录的父目录不存在/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
