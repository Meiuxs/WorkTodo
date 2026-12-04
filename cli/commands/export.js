import { writeFile } from 'node:fs/promises';
import { UsageError } from '../args.js';

export async function exportCommand(parsed, context) {
  const file = parsed.positionals[0];
  if (file === undefined) throw new UsageError('export 需要输出文件路径');
  // createBackup 会写 lastExportedAt 元数据；必须一开始就拿写锁，
  // 否则 WAL 下 DEFERRED 读快照升级写锁会因并发写入立即报 SQLITE_BUSY_SNAPSHOT。
  const snapshot = await context.withTransaction(() => context.backupService.createBackup(), 'IMMEDIATE');
  await writeFile(file, context.backupService.serializeBackup(snapshot), 'utf8');
  return { file, taskCount: snapshot.tasks.length };
}
