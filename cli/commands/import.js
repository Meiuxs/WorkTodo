import { readFile } from 'node:fs/promises';
import { isServerRunning } from '../../server/storage/sqlite/lock.js';
import { UsageError } from '../args.js';

export async function importCommand(parsed, context) {
  const file = parsed.positionals[0];
  if (file === undefined) throw new UsageError('import 需要备份文件路径');
  if (isServerRunning(context.dataDir)) {
    const error = new Error('服务器正在运行，请先停止服务器再导入');
    error.name = 'ServerRunningError';
    throw error;
  }
  const text = await readFile(file, 'utf8');
  const mode = parsed.options.replace === true ? 'replace' : 'merge';
  return context.withTransaction(() => context.backupService.importBackup(text, mode));
}
