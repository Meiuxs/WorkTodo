import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { migrate, readUserVersion } from './migrations.js';
import { acquireMigrationLock, isServerRunning } from './lock.js';
import { withBusyRetry } from './busy.js';
import { SERVER_SCHEMA_VERSION } from './schema.js';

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

export async function openDatabase({ dataDir, migrate: runMigrations = true, isServer = false }) {
  mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const dbPath = path.join(dataDir, 'worktodo.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA busy_timeout = 3000');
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
  if (connection.inTransaction > 0) {
    connection.inTransaction += 1;
    try {
      return await fn();
    } finally {
      connection.inTransaction -= 1;
    }
  }
  await withBusyRetry(() => connection.db.exec(`BEGIN ${mode}`));
  connection.inTransaction = 1;
  try {
    const result = await fn();
    await withBusyRetry(() => connection.db.exec('COMMIT'));
    return result;
  } catch (error) {
    rollbackPreservingError(connection, error);
    throw error;
  } finally {
    connection.inTransaction = 0;
  }
}
