import { readFile, stat } from 'node:fs/promises';

import { importDirectoryBackup } from '../../server/backup/directory.js';
import { isServerRunning } from '../../server/storage/sqlite/lock.js';
import { ValidationError } from '../../src/domain/errors.js';
import { UsageError } from '../args.js';

export async function importCommand(parsed, context) {
  const source = parsed.positionals[0];
  if (source === undefined) throw new UsageError('import 需要备份文件或目录路径');
  if (isServerRunning(context.dataDir)) {
    const error = new Error('服务器正在运行，请先停止服务器再导入');
    error.name = 'ServerRunningError';
    throw error;
  }
  let info;
  try {
    info = await stat(source);
  } catch (error) {
    if (error.code === 'ENOENT') throw new ValidationError('备份文件或目录不存在');
    throw error;
  }
  if (info.isDirectory()) {
    // 目录导入会整库替换，必须显式确认；这里用 ValidationError 让 CLI 以
    // “输入不完整/不安全”的退出码结束，而不是普通的用法错误。
    if (parsed.options.replace !== true) {
      throw new ValidationError('导入备份目录必须使用 --replace');
    }
    return importDirectoryBackup({
      sourceDir: source,
      backupService: context.backupService,
      withTransaction: context.withTransaction,
    });
  }
  const text = await readFile(source, 'utf8');
  const mode = parsed.options.replace === true ? 'replace' : 'merge';
  return context.withTransaction(() => context.backupService.importBackup(text, mode));
}
