import { AsyncLocalStorage } from 'node:async_hooks';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

import { ensurePrivateDirectory, secureDatabaseFiles } from '../data-dir.js';
import { migrate, readUserVersion } from './migrations.js';
import { acquireMigrationLock, isServerRunning } from './lock.js';
import { withBusyRetry } from './busy.js';
import { SERVER_SCHEMA_VERSION } from './schema.js';

// 记录当前异步调用链已经加入了哪些连接的事务，用来区分“事务内部的嵌套调用”
// 与“同一连接上的并发顶层调用”。后者必须报错，否则会静默并入第一个事务。
const transactionScope = new AsyncLocalStorage();

function closeQuietly(db) {
  try { db.close(); } catch {}
}

function rollbackPreservingError(connection, originalError) {
  try {
    connection.db.exec('ROLLBACK');
  } catch (rollbackError) {
    if (originalError !== null
      && (typeof originalError === 'object' || typeof originalError === 'function')) {
      try { originalError.rollbackError = rollbackError; } catch {}
    }
  }
}

function concurrentTransactionError() {
  const error = new Error('同一数据库连接上的事务必须串行执行，请等待当前事务结束后再试');
  error.name = 'ConcurrentTransactionError';
  return error;
}

export async function openDatabase({
  dataDir, migrate: runMigrations = true, isServer = false,
  busyTimeout = 3000, busyDelays,
}) {
  ensurePrivateDirectory(dataDir);
  ensurePrivateDirectory(path.join(dataDir, 'backups'));
  const dbPath = path.join(dataDir, 'worktodo.db');
  const db = new DatabaseSync(dbPath);
  secureDatabaseFiles(dbPath);
  try {
    // busy_timeout 必须先于任何可能加锁的语句：并发打开时，切换 WAL 需要
    // 独占锁，若此时才设置 busy_timeout 会直接抛出 database is locked。
    db.exec(`PRAGMA busy_timeout = ${busyTimeout}`);
    await withBusyRetry(() => db.exec('PRAGMA journal_mode = WAL'), busyDelays);
    // WAL 切换会创建 -wal/-shm，创建后立即收紧为 0600。
    secureDatabaseFiles(dbPath);
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA foreign_keys = OFF');
  } catch (error) {
    closeQuietly(db);
    throw error;
  }
  const connection = { db, dbPath, dataDir, inTransaction: 0 };
  if (!runMigrations) return connection;

  let lock = null;
  try {
    const version = readUserVersion(db);
    // 已是最新版本时不加锁，避免并发启动的 CLI 在 migration.lock 上互相阻塞。
    if (version !== SERVER_SCHEMA_VERSION) {
      if (!isServer && isServerRunning(dataDir)) {
        const error = new Error('服务器正在运行，请先停止服务器再升级数据库');
        error.name = 'ServerRunningError';
        throw error;
      }
      lock = acquireMigrationLock(dataDir);
    }
    await migrate(connection);
    // 迁移是首次批量写入，可能在这时才创建 -wal/-shm。
    secureDatabaseFiles(dbPath);
    return connection;
  } catch (error) {
    // 迁移或加锁失败时必须关闭句柄，否则 Windows 上会锁住数据库文件。
    closeQuietly(db);
    throw error;
  } finally {
    lock?.release();
  }
}

export async function withTransaction(connection, fn, mode = 'IMMEDIATE') {
  // BEGIN 是异步重试入口；在 await 之前同步设置启动中状态，避免并发顶层调用
  // 在 BEGIN 完成前第二个调用直接执行 BEGIN 或误并入事务。
  if (connection.inTransaction === 'starting') throw concurrentTransactionError();
  if (connection.inTransaction > 0) {
    const scope = transactionScope.getStore();
    if (!scope?.has(connection)) throw concurrentTransactionError();
    connection.inTransaction += 1;
    try {
      return await fn();
    } finally {
      connection.inTransaction -= 1;
    }
  }
  connection.inTransaction = 'starting';
  try {
    await withBusyRetry(() => connection.db.exec(`BEGIN ${mode}`));
  } catch (error) {
    connection.inTransaction = 0;
    throw error;
  }
  connection.inTransaction = 1;
  try {
    const scope = new Set(transactionScope.getStore() ?? []);
    scope.add(connection);
    const result = await transactionScope.run(scope, () => fn());
    await withBusyRetry(() => connection.db.exec('COMMIT'));
    return result;
  } catch (error) {
    rollbackPreservingError(connection, error);
    throw error;
  } finally {
    connection.inTransaction = 0;
  }
}
