import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isServerRunning } from '../../server/storage/sqlite/lock.js';
import { SERVER_SCHEMA_VERSION } from '../../server/storage/sqlite/schema.js';

export async function doctorCommand(parsed, context) {
  const version = context.connection.db.prepare('PRAGMA user_version').get().user_version;
  const integrity = context.connection.db.prepare('PRAGMA integrity_check').get().integrity_check;
  let migrationLock = false;
  try {
    const owner = JSON.parse(readFileSync(path.join(context.dataDir, 'migration.lock'), 'utf8'));
    migrationLock = Number.isInteger(owner.pid);
  } catch {}
  return {
    schemaVersion: version,
    expectedSchemaVersion: SERVER_SCHEMA_VERSION,
    integrity,
    serverRunning: isServerRunning(context.dataDir),
    migrationLock,
    dataDir: context.dataDir,
  };
}
