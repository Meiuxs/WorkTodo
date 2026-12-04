import { ValidationError } from '../../src/domain/errors.js';

const ACTIONS = new Set(['preview', 'import', 'clear', 'export']);

/**
 * 创建备份操作处理器。
 *
 * HTTP 串行队列只覆盖本进程的备份请求；每个操作还必须在外层事务中执行，
 * 让 SQLite 写锁覆盖“读取当前数据 → 校验/合并 → 写入”的整段流程，
 * 防止 CLI/MCP 进程在 replaceAll 之间插入写入。
 */
export function createBackupHandler({ backupService, queue, withTransaction }) {
  return function handleBackup(action, body) {
    if (!ACTIONS.has(action)) throw new ValidationError(`不支持的备份操作：${action}`);
    return queue.run(() => {
      if (action === 'preview') {
        if (typeof body?.text !== 'string') throw new ValidationError('缺少备份内容');
        return withTransaction(() => backupService.previewImport(body.text), 'DEFERRED');
      }
      if (action === 'import') {
        if (typeof body?.text !== 'string') throw new ValidationError('缺少备份内容');
        if (body.mode !== 'merge' && body.mode !== 'replace') throw new ValidationError('导入方式必须是 merge 或 replace');
        return withTransaction(() => backupService.importBackup(body.text, body.mode), 'IMMEDIATE');
      }
      if (action === 'export') {
        // createBackup 会写 lastExportedAt 元数据；DEFERRED 先取读快照再升级写锁，
        // 跨进程并发写入时会直接 SQLITE_BUSY_SNAPSHOT，busy_timeout 无法等待。
        return withTransaction(async () => {
          const snapshot = await backupService.createBackup();
          return backupService.serializeBackup(snapshot);
        }, 'IMMEDIATE');
      }
      return withTransaction(() => backupService.clearAllData(), 'IMMEDIATE');
    });
  };
}
