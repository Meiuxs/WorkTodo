import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { DatabaseSync } from 'node:sqlite';

import { openDatabase, withTransaction } from '../../server/storage/sqlite/connection.js';
import { withBusyRetry, isBusyError } from '../../server/storage/sqlite/busy.js';
import { SERVER_SCHEMA_VERSION } from '../../server/storage/sqlite/schema.js';
import { acquireServerLock, releaseLock, recoverStaleLock } from '../../server/storage/sqlite/lock.js';

async function createDataDir() {
  return mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
}

function deadProcessPid() {
  return spawnSync(process.execPath, ['-e', '']).pid;
}

test('数据目录与数据库文件使用私有权限', async (t) => {
  const parent = await createDataDir();
  const dataDir = path.join(parent, 'nested');
  const connection = await openDatabase({ dataDir });
  try {
    if (process.platform === 'win32') {
      // Windows 忽略 POSIX 权限位，只验证目录与数据库文件正常创建。
      assert.equal(existsSync(connection.dbPath), true);
      t.diagnostic('Windows 忽略 POSIX 权限位，跳过 mode 断言');
      return;
    }
    assert.equal(statSync(dataDir).mode & 0o777, 0o700);
    assert.equal(statSync(connection.dbPath).mode & 0o777, 0o600);
    for (const suffix of ['-wal', '-shm']) {
      const file = `${connection.dbPath}${suffix}`;
      if (existsSync(file)) {
        assert.equal(statSync(file).mode & 0o777, 0o600, `${suffix} 应使用 0600`);
      }
    }
  } finally {
    connection.db.close();
    await rm(parent, { recursive: true, force: true });
  }
});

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

test('并发打开时等待写锁释放并最终进入 WAL', async () => {
  const dataDir = await createDataDir();
  const dbPath = path.join(dataDir, 'worktodo.db');
  const holder = new DatabaseSync(dbPath);
  try {
    holder.exec('CREATE TABLE IF NOT EXISTS probe (id INTEGER PRIMARY KEY)');
    holder.exec('BEGIN IMMEDIATE');
    holder.prepare('INSERT INTO probe (id) VALUES (?)').run(1);

    const opening = openDatabase({ dataDir, busyTimeout: 2000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    holder.exec('ROLLBACK');

    const connection = await opening;
    try {
      assert.equal(connection.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    } finally {
      connection.db.close();
    }
  } finally {
    try { holder.exec('ROLLBACK'); } catch {}
    holder.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('并发打开超过重试预算时抛出 BusyError 而非原始 database is locked', async () => {
  const dataDir = await createDataDir();
  const dbPath = path.join(dataDir, 'worktodo.db');
  const holder = new DatabaseSync(dbPath);
  try {
    holder.exec('CREATE TABLE IF NOT EXISTS probe (id INTEGER PRIMARY KEY)');
    holder.exec('BEGIN IMMEDIATE');
    holder.prepare('INSERT INTO probe (id) VALUES (?)').run(1);

    await assert.rejects(
      () => openDatabase({ dataDir, busyTimeout: 50, busyDelays: [10, 10, 10] }),
      (error) => error.name === 'BusyError' && /数据库正忙/.test(error.message),
    );
  } finally {
    try { holder.exec('ROLLBACK'); } catch {}
    holder.close();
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
  const deadPid = deadProcessPid();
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

test('并发回收陈旧锁时不会删除另一个进程刚建立的活锁', async () => {
  const dataDir = await createDataDir();
  try {
    const file = path.join(dataDir, 'server.lock');
    const staleOwner = { pid: deadProcessPid(), createdAt: '2026-01-01T00:00:00.000Z' };
    writeFileSync(file, JSON.stringify(staleOwner));
    // A、B 都读到了同一个陈旧 owner；A 先完成回收并建立了自己的活锁。
    const liveOwner = { pid: process.pid, createdAt: new Date().toISOString() };
    writeFileSync(file, JSON.stringify(liveOwner));

    // B 的回收必须发现文件已变化，不能删除 A 的活锁。
    assert.equal(recoverStaleLock(file, staleOwner), false);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), liveOwner);
    // 后续获取锁也只能看到活锁并拒绝，而不是把 A 的锁回收掉。
    assert.throws(() => acquireServerLock(dataDir), /另一个 WorkTodo 进程/);
    assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), liveOwner);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('空锁文件：新文件报错，超过宽限期后自动回收', async () => {
  const dataDir = await createDataDir();
  try {
    const file = path.join(dataDir, 'server.lock');
    writeFileSync(file, '');
    assert.throws(
      () => acquireServerLock(dataDir),
      (error) => /内容不完整/.test(error.message),
    );
    assert.equal(existsSync(file), true);

    const past = new Date(Date.now() - 5000);
    utimesSync(file, past, past);
    const lock = acquireServerLock(dataDir);
    try {
      const owner = JSON.parse(readFileSync(file, 'utf8'));
      assert.equal(owner.pid, process.pid);
    } finally {
      releaseLock(lock);
    }
    assert.equal(existsSync(file), false);
    // 原子发布不会留下临时文件。
    assert.deepEqual(readdirSync(dataDir), []);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('同一连接并发顶层事务确定性拒绝，随后仍可正常事务', async () => {
  const dataDir = await createDataDir();
  const connection = await openDatabase({ dataDir });
  try {
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const first = withTransaction(connection, async () => {
      connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('first', '"1"');
      await gate;
      return 'first';
    });
    // 第一个调用已进入 BEGIN 的 await，第二个顶层调用必须稳定拒绝。
    await assert.rejects(
      withTransaction(connection, async () => 'second'),
      (error) => error.name === 'ConcurrentTransactionError' && /串行/.test(error.message),
    );
    release();
    assert.equal(await first, 'first');
    assert.equal(connection.inTransaction, 0);

    const later = await withTransaction(connection, async () => {
      connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('later', '"2"');
      return 'later';
    });
    assert.equal(later, 'later');
    assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM app_state').get().count, 2);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('事务执行期间来自其他调用链的顶层事务不会静默并入', async () => {
  const dataDir = await createDataDir();
  const connection = await openDatabase({ dataDir });
  try {
    let enter;
    const entered = new Promise((resolve) => { enter = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const first = withTransaction(connection, async () => {
      enter();
      await gate;
      return 'first';
    });
    await entered;
    assert.equal(connection.inTransaction, 1);
    await assert.rejects(
      withTransaction(connection, async () => 'late-arrival'),
      (error) => error.name === 'ConcurrentTransactionError',
    );
    release();
    assert.equal(await first, 'first');
    assert.equal(connection.inTransaction, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('事务内 await 之后发起的嵌套调用仍加入外层', async () => {
  const dataDir = await createDataDir();
  const connection = await openDatabase({ dataDir });
  try {
    await withTransaction(connection, async () => {
      await Promise.resolve();
      await withTransaction(connection, async () => {
        await Promise.resolve();
        connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('k', '"v"');
      });
      assert.equal(connection.inTransaction, 1);
    });
    assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM app_state').get().count, 1);
    assert.equal(connection.inTransaction, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
