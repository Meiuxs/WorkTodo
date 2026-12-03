import { backup } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { SCHEMA_V1, SERVER_SCHEMA_VERSION } from './schema.js';
import { withBusyRetry } from './busy.js';

export function readUserVersion(db) {
  return db.prepare('PRAGMA user_version').get().user_version;
}

function rollbackPreservingError(connection, originalError) {
  try {
    connection.db.exec('ROLLBACK');
  } catch (rollbackError) {
    // ROLLBACK 失败不能覆盖真正的失败原因，但要留下线索便于诊断。
    if (originalError !== null
      && (typeof originalError === 'object' || typeof originalError === 'function')) {
      try { originalError.rollbackError = rollbackError; } catch {}
    }
  }
}

export async function migrate(connection) {
  const current = readUserVersion(connection.db);
  if (current > SERVER_SCHEMA_VERSION) {
    throw new Error('数据库由更高版本的 WorkTodo 创建，请升级后再试');
  }
  if (current === SERVER_SCHEMA_VERSION) return;
  if (current > 0) {
    const backupDir = path.join(connection.dataDir, 'backups');
    mkdirSync(backupDir, { recursive: true });
    const snapshot = path.join(backupDir,
      `pre-migration-v${current}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    await backup(connection.db, snapshot);
  }
  await withBusyRetry(() => connection.db.exec('BEGIN IMMEDIATE'));
  try {
    const version = readUserVersion(connection.db);
    if (version < 1) connection.db.exec(SCHEMA_V1);
    connection.db.exec(`PRAGMA user_version = ${SERVER_SCHEMA_VERSION}`);
    await withBusyRetry(() => connection.db.exec('COMMIT'));
  } catch (error) {
    rollbackPreservingError(connection, error);
    throw error;
  }
}
