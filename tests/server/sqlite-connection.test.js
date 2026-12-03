import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DatabaseSync } from 'node:sqlite';

import { openDatabase, withTransaction } from '../../server/storage/sqlite/connection.js';
import { withBusyRetry, isBusyError } from '../../server/storage/sqlite/busy.js';
import { SERVER_SCHEMA_VERSION } from '../../server/storage/sqlite/schema.js';
import { acquireServerLock, releaseLock } from '../../server/storage/sqlite/lock.js';

async function createDataDir() {
  return mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
}

test('SQLite 建库、版本、WAL 与事务回滚', async () => {
  const dataDir = await createDataDir();
  const connection = await openDatabase({ dataDir });
  try {
    assert.equal(connection.db.prepare('PRAGMA user_version').get().user_version, SERVER_SCHEMA_VERSION);
    assert.equal(connection.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    await assert.rejects(() => withTransaction(connection, async () => {
      connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('a', '"1"');
      throw new Error('boom');
    }), /boom/);
    assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM app_state').get().count, 0);
    assert.equal(connection.inTransaction, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('嵌套 withTransaction 加入外层事务', async () => {
  const dataDir = await createDataDir();
  const connection = await openDatabase({ dataDir });
  try {
    await assert.rejects(() => withTransaction(connection, async () => {
      await withTransaction(connection, async () => {
        connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('k', '"v"');
      });
      assert.equal(connection.inTransaction, 1);
      throw new Error('outer');
    }), /outer/);
    assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM app_state').get().count, 0);
    assert.equal(connection.inTransaction, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('SQLITE_BUSY 自动重试后成功', async () => {
  let calls = 0;
  const result = await withBusyRetry(() => {
    calls += 1;
    if (calls < 3) {
      const error = new Error('database is locked');
      error.code = 'SQLITE_BUSY';
      throw error;
    }
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(calls, 3);
});

test('重试耗尽后抛出 BusyError', async () => {
  await assert.rejects(() => withBusyRetry(() => {
    const error = new Error('database is locked');
    error.code = 'SQLITE_BUSY';
    throw error;
  }), (error) => error.name === 'BusyError' && /数据库正忙/.test(error.message));
});

test('识别 node:sqlite 真实抛出的 SQLITE_BUSY', async () => {
  const dataDir = await createDataDir();
  const dbPath = path.join(dataDir, 'busy.db');
  const writer = new DatabaseSync(dbPath);
  const contender = new DatabaseSync(dbPath);
  try {
    writer.exec('PRAGMA journal_mode = WAL');
    writer.exec('CREATE TABLE probe (id INTEGER PRIMARY KEY)');
    contender.exec('PRAGMA busy_timeout = 0');
    writer.exec('BEGIN IMMEDIATE');
    writer.prepare('INSERT INTO probe (id) VALUES (?)').run(1);
    let busy;
    try {
      contender.exec('BEGIN IMMEDIATE');
    } catch (error) {
      busy = error;
    }
    assert.ok(busy, '应捕获 SQLITE_BUSY');
    assert.equal(isBusyError(busy), true);
  } finally {
    try { writer.exec('ROLLBACK'); } catch {}
    writer.close();
    contender.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('回滚失败不掩盖原始错误', async () => {
  const connection = {
    inTransaction: 0,
    db: {
      exec(sql) {
        if (sql === 'BEGIN IMMEDIATE') return;
        if (sql === 'COMMIT') throw new Error('commit failed');
        if (sql === 'ROLLBACK') throw new Error('rollback failed');
        throw new Error(`unexpected ${sql}`);
      },
    },
  };
  await assert.rejects(() => withTransaction(connection, async () => 'unused'), (error) => {
    assert.equal(error.message, 'commit failed');
    assert.equal(error.rollbackError?.message, 'rollback failed');
    return true;
  });
});

test('迁移失败时关闭句柄并释放迁移锁', async () => {
  const dataDir = await createDataDir();
  const dbPath = path.join(dataDir, 'worktodo.db');
  const raw = new DatabaseSync(dbPath);
  raw.exec(`PRAGMA user_version = ${SERVER_SCHEMA_VERSION + 1}`);
  raw.close();

  await assert.rejects(() => openDatabase({ dataDir }), /更高版本/);
  assert.equal(existsSync(path.join(dataDir, 'migration.lock')), false);
  // Windows 上若数据库句柄未关闭，删除会失败。
  await rm(dataDir, { recursive: true, force: true });
});

test('服务器运行中拒绝迁移，isServer 时放行', async () => {
  const dataDir = await createDataDir();
  writeFileSync(path.join(dataDir, 'server.lock'), JSON.stringify({
    pid: process.pid, createdAt: new Date().toISOString(),
  }));
  try {
    await assert.rejects(
      () => openDatabase({ dataDir }),
      (error) => error.name === 'ServerRunningError' && /服务器正在运行/.test(error.message),
    );

    const connection = await openDatabase({ dataDir, isServer: true });
    try {
      assert.equal(
        connection.db.prepare('PRAGMA user_version').get().user_version,
        SERVER_SCHEMA_VERSION,
      );
    } finally {
      connection.db.close();
    }
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('migrate:false 只打开连接不迁移', async () => {
  const dataDir = await createDataDir();
  const connection = await openDatabase({ dataDir, migrate: false });
  try {
    assert.equal(connection.db.prepare('PRAGMA user_version').get().user_version, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('死进程遗留的锁可被回收', async () => {
  const dataDir = await createDataDir();
  const child = spawnSync(process.execPath, ['-e', '']);
  const deadPid = child.pid;
  writeFileSync(path.join(dataDir, 'migration.lock'), JSON.stringify({ pid: deadPid }));
  writeFileSync(path.join(dataDir, 'server.lock'), JSON.stringify({ pid: deadPid }));

  const connection = await openDatabase({ dataDir });
  try {
    assert.equal(connection.db.prepare('PRAGMA user_version').get().user_version, SERVER_SCHEMA_VERSION);
    assert.equal(existsSync(path.join(dataDir, 'migration.lock')), false);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('acquireServerLock 与 releaseLock 成对生效', async () => {
  const dataDir = await createDataDir();
  const lock = acquireServerLock(dataDir);
  try {
    assert.equal(existsSync(path.join(dataDir, 'server.lock')), true);
  } finally {
    releaseLock(lock);
  }
  assert.equal(existsSync(path.join(dataDir, 'server.lock')), false);
  await rm(dataDir, { recursive: true, force: true });
});
