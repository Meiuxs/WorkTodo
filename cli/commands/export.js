import { writeFile } from 'node:fs/promises';

import { exportDirectoryBackup } from '../../server/backup/directory.js';
import { UsageError } from '../args.js';

export async function exportCommand(parsed, context) {
  // --dir 分支必须先于位置参数校验：目录导出不需要输出文件路径。
  if (parsed.options.dir !== undefined) {
    const dir = parsed.options.dir;
    const result = await exportDirectoryBackup({
      targetDir: dir,
      backupService: context.backupService,
      withTransaction: context.withTransaction,
    });
    return {
      dir,
      fileCount: result.fileCount,
      taskCount: result.taskCount,
      resourceCopyWarnings: result.resourceCopyWarnings,
    };
  }
  const file = parsed.positionals[0];
  if (file === undefined) throw new UsageError('export 需要输出文件路径');
  // createBackup 会写 lastExportedAt 元数据；必须一开始就拿写锁，
  // 否则 WAL 下 DEFERRED 读快照升级写锁会因并发写入立即报 SQLITE_BUSY_SNAPSHOT。
  const snapshot = await context.withTransaction(() => context.backupService.createBackup(), 'IMMEDIATE');
  await writeFile(file, context.backupService.serializeBackup(snapshot), 'utf8');
  return { file, taskCount: snapshot.tasks.length };
}
