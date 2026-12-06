import test from 'node:test';
import assert from 'node:assert/strict';
import { SnapshotService } from '../../src/services/snapshot-service.js';

function fakeRepository(initial = []) {
  const records = new Map(initial.map((record) => [record.id, record]));
  return {
    records,
    async list() {
      return [...records.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    },
    async get(id) { return records.get(id); },
    async create(record) { records.set(record.id, record); return record; },
    async remove(id) { records.delete(id); },
    async prune(keep) {
      const stale = (await this.list()).slice(keep);
      for (const record of stale) records.delete(record.id);
      return stale.length;
    },
  };
}

function fakeBackup({ exportedAt = '2026-12-05T12:00:00.000Z' } = {}) {
  const calls = { createBackup: [], importBackup: [] };
  let counter = 0;
  return {
    calls,
    async createBackup(options) {
      calls.createBackup.push(options);
      // 每次导出时间向后走一分钟：真实快照不会落在同一毫秒上。
      const stamp = new Date(Date.parse(exportedAt) + counter * 60000).toISOString();
      counter += 1;
      return {
        exportedAt: stamp,
        tasks: [{ id: 'task-1' }, { id: 'task-2' }],
        resources: [{ id: 'resource-1' }],
      };
    },
    serializeBackup(snapshot) { return JSON.stringify(snapshot); },
    async exportBlobCopies() { return []; },
    async importBackup(json, mode, options) {
      calls.importBackup.push({ json, mode, options });
      return { taskCount: 2, conflicts: [] };
    },
  };
}

test('创建快照保存完整 JSON、元数据并只保留最新 N 份', async () => {
  const repository = fakeRepository();
  const backupService = fakeBackup();
  let counter = 0;
  const service = new SnapshotService({
    backupService,
    repository,
    generateId: () => `snapshot-${++counter}`,
    appVersion: '1.12.0',
    keep: 2,
    now: () => new Date('2026-12-05T12:00:00.000Z'),
  });

  const first = await service.create();
  assert.equal(first.taskCount, 2);
  assert.equal(first.resourceCount, 1);
  // 快照不是用户导出，不能让“最近导出时间”被悄悄刷新。
  assert.deepEqual(backupService.calls.createBackup, [{ trackExport: false }]);

  await service.create();
  await service.create();
  const list = await service.list();
  assert.equal(list.length, 2);
  assert.deepEqual(list.map((item) => item.id), ['snapshot-3', 'snapshot-2']);
});

test('ensureDaily 同一天只创建一次，跨天后重新创建', async () => {
  const repository = fakeRepository();
  let now = new Date('2026-12-05T08:00:00.000Z');
  let counter = 0;
  const service = new SnapshotService({
    backupService: fakeBackup(),
    repository,
    generateId: () => `snapshot-${++counter}`,
    now: () => now,
  });

  assert.notEqual(await service.ensureDaily(), null);
  assert.equal(await service.ensureDaily(), null);
  now = new Date('2026-12-06T08:00:00.000Z');
  assert.notEqual(await service.ensureDaily(), null);
  assert.equal((await service.list()).length, 2);
});

test('恢复快照走覆盖导入并回传文件副本', async () => {
  const blob = new Blob(['副本']);
  const repository = fakeRepository([{
    id: 'snapshot-1',
    createdAt: '2026-12-05T12:00:00.000Z',
    taskCount: 2,
    resourceCount: 1,
    size: 123,
    json: '{"schemaVersion":2}',
    blobs: [['resource-1', blob]],
  }]);
  const backupService = fakeBackup();
  const service = new SnapshotService({
    backupService,
    repository,
    generateId: () => 'unused',
  });

  await service.restore('snapshot-1');
  assert.equal(backupService.calls.importBackup.length, 1);
  const [call] = backupService.calls.importBackup;
  assert.equal(call.mode, 'replace');
  assert.equal(call.json, '{"schemaVersion":2}');
  assert.equal(call.options.blobs.get('resource-1'), blob);

  await assert.rejects(() => service.restore('missing'), /已经不存在/);
});
