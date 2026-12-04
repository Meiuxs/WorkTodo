import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createCliContext } from '../../cli/context.js';
import { exportDirectoryBackup, importDirectoryBackup } from '../../server/backup/directory.js';
import { ValidationError } from '../../src/domain/errors.js';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';
const TASK_ID = '33333333-3333-4333-8333-333333333333';
const EVENT_ID = '44444444-4444-4444-8444-444444444444';
const RESOURCE_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const BLOB_TEXT = '目录备份附件内容';

async function withTempRoot(body) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'worktodo-dir-backup-'));
  try {
    return await body(root);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

async function openContext(dataDir) {
  return createCliContext({ dataDir });
}

async function seedSource(context) {
  await context.repositories.tasks.create(
    createTask({ title: '目录备份任务', scheduledDate: '2026-12-03' }, NOW, TASK_ID),
    { id: EVENT_ID, taskId: TASK_ID, type: 'CREATE', occurredAt: NOW, detail: null },
  );
  const blob = new Blob([BLOB_TEXT], { type: 'text/plain' });
  await context.repositories.resources.create({
    id: RESOURCE_ID,
    type: 'file',
    title: '附件',
    note: '',
    url: null,
    fileName: 'note.txt',
    mimeType: 'text/plain',
    size: blob.size,
    lastModified: null,
    storageMode: 'copy',
    blob,
    content: null,
    createdAt: NOW,
    updatedAt: NOW,
    revision: 0,
  });
}

async function exportFrom(context, targetDir) {
  return exportDirectoryBackup({
    targetDir,
    backupService: context.backupService,
    withTransaction: context.withTransaction,
  });
}

async function importInto(context, sourceDir) {
  return importDirectoryBackup({
    sourceDir,
    backupService: context.backupService,
    withTransaction: context.withTransaction,
  });
}

test('导出目录写入 backup.json 与 blobs，元数据不含 Blob', async () => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    try {
      await seedSource(source);
      const result = await exportFrom(source, targetDir);
      assert.deepEqual(result, { fileCount: 1, taskCount: 1 });

      const metadata = JSON.parse(await readFile(path.join(targetDir, 'backup.json'), 'utf8'));
      assert.equal(metadata.resourceCopyWarnings, 0);
      const [resource] = metadata.resources;
      assert.equal(resource.id, RESOURCE_ID);
      assert.equal(resource.blob, null);
      assert.equal(resource.copyIncluded, false);

      const blobText = await readFile(path.join(targetDir, 'blobs', RESOURCE_ID), 'utf8');
      assert.equal(blobText, BLOB_TEXT);
    } finally {
      source.close();
    }
  });
});

test('导入目录恢复任务与资料 Blob', async () => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    const destination = await openContext(path.join(root, 'destination-data'));
    try {
      await seedSource(source);
      await exportFrom(source, targetDir);

      const result = await importInto(destination, targetDir);
      assert.equal(result.taskCount, 1);
      assert.deepEqual(result.missingBlobs, []);

      const resource = await destination.repositories.resources.get(RESOURCE_ID, { includeBlob: true });
      assert.ok(resource.blob instanceof Blob);
      assert.equal(await resource.blob.text(), BLOB_TEXT);
      const task = await destination.repositories.tasks.get(TASK_ID);
      assert.equal(task.title, '目录备份任务');
    } finally {
      source.close();
      destination.close();
    }
  });
});

test('blobs 文件缺失时导入成功并报告 missingBlobs', async () => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    const destination = await openContext(path.join(root, 'destination-data'));
    try {
      await seedSource(source);
      await exportFrom(source, targetDir);
      await unlink(path.join(targetDir, 'blobs', RESOURCE_ID));

      const result = await importInto(destination, targetDir);
      assert.deepEqual(result.missingBlobs, [RESOURCE_ID]);
      const resource = await destination.repositories.resources.get(RESOURCE_ID, { includeBlob: true });
      assert.equal(resource.copyIncluded, false);
      assert.equal(resource.blob, null);
    } finally {
      source.close();
      destination.close();
    }
  });
});

test('backup.json 中资料 ID 越界时抛 ValidationError 且数据库不变', async () => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    const destination = await openContext(path.join(root, 'destination-data'));
    try {
      await seedSource(source);
      await exportFrom(source, targetDir);
      const backupFile = path.join(targetDir, 'backup.json');
      const metadata = JSON.parse(await readFile(backupFile, 'utf8'));
      metadata.resources[0].id = '../evil';
      await writeFile(backupFile, JSON.stringify(metadata));

      await assert.rejects(() => importInto(destination, targetDir), ValidationError);
      const tasks = await destination.repositories.tasks.exportAll();
      assert.deepEqual(tasks.tasks, []);
      const resources = await destination.repositories.resources.exportAll();
      assert.deepEqual(resources.resources, []);
    } finally {
      source.close();
      destination.close();
    }
  });
});

test('导出遇到越界资料 ID 时抛 ValidationError 并清理临时目录', async () => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    try {
      const blob = new Blob(['越界'], { type: 'text/plain' });
      await source.repositories.resources.create({
        id: '../evil',
        type: 'file',
        title: '越界资料',
        note: '',
        url: null,
        fileName: 'evil.txt',
        mimeType: 'text/plain',
        size: blob.size,
        lastModified: null,
        storageMode: 'copy',
        blob,
        content: null,
        createdAt: NOW,
        updatedAt: NOW,
        revision: 0,
      });

      await assert.rejects(() => exportFrom(source, targetDir), ValidationError);
      const entries = await readdir(root);
      assert.deepEqual(entries.filter((name) => name.startsWith('.worktodo-export-')), []);
      await assert.rejects(() => readFile(path.join(targetDir, 'backup.json'), 'utf8'), /ENOENT/);
    } finally {
      source.close();
    }
  });
});

test('blobs 文件是符号链接时拒绝导入', async (t) => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    const destination = await openContext(path.join(root, 'destination-data'));
    try {
      await seedSource(source);
      await exportFrom(source, targetDir);
      const blobFile = path.join(targetDir, 'blobs', RESOURCE_ID);
      await unlink(blobFile);
      const outside = path.join(root, 'outside');
      await mkdir(outside);
      try {
        await symlink(outside, blobFile, process.platform === 'win32' ? 'junction' : 'dir');
      } catch (error) {
        t.skip(`当前平台无法创建符号链接（${error.code}），跳过符号链接导入测试`);
        return;
      }

      await assert.rejects(() => importInto(destination, targetDir), ValidationError);
    } finally {
      source.close();
      destination.close();
    }
  });
});

test('目标目录已存在时拒绝导出且不留下临时目录', async () => {
  await withTempRoot(async (root) => {
    const source = await openContext(path.join(root, 'source-data'));
    const targetDir = path.join(root, 'backup-dir');
    try {
      await seedSource(source);
      await mkdir(targetDir);
      await assert.rejects(() => exportFrom(source, targetDir), ValidationError);

      const entries = await readdir(root);
      assert.deepEqual(entries.filter((name) => name.startsWith('.worktodo-export-')), []);
    } finally {
      source.close();
    }
  });
});
