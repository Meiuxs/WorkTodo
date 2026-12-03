import { writeFile } from 'node:fs/promises';
import { UsageError } from '../args.js';

export async function exportCommand(parsed, context) {
  const file = parsed.positionals[0];
  if (file === undefined) throw new UsageError('export 需要输出文件路径');
  const snapshot = await context.withTransaction(() => context.backupService.createBackup(), 'DEFERRED');
  await writeFile(file, context.backupService.serializeBackup(snapshot), 'utf8');
  return { file, taskCount: snapshot.tasks.length };
}
