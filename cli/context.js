import os from 'node:os';
import path from 'node:path';

import { ensurePrivateDirectory } from '../server/storage/data-dir.js';
import { readPackageVersion } from '../server/runtime/version.js';
import { openDatabase, withTransaction } from '../server/storage/sqlite/connection.js';
import { createSqliteRepositories } from '../server/storage/sqlite/index.js';
import { TaskService } from '../src/services/task-service.js';
import { SubtaskService } from '../src/services/subtask-service.js';
import { RecurringService } from '../src/services/recurring-service.js';
import { TaskQueryService } from '../src/services/task-query-service.js';
import { StatisticsService } from '../src/services/statistics-service.js';
import { SummaryService } from '../src/services/summary-service.js';
import { TagService } from '../src/services/tag-service.js';
import { BackupService } from '../src/services/backup-service.js';
import { generateId } from '../src/shared/ids.js';

// 与 server/main.js 的 defaultDataDir() 保持一致（相同环境变量与平台路径）。
// 这里保留一份副本以避免 CLI 依赖服务器启动模块；修改任意一侧时必须同步另一侧。
export function defaultDataDir() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'WorkTodo');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'WorkTodo');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'worktodo');
}

export async function createCliContext({ dataDir = process.env.WORKTODO_DATA_DIR ?? defaultDataDir(), migrate = true } = {}) {
  ensurePrivateDirectory(dataDir);
  const connection = await openDatabase({ dataDir, migrate });
  const repositories = createSqliteRepositories({ connection });
  const taskService = new TaskService(repositories.tasks);
  const subtaskService = new SubtaskService(taskService, repositories.tasks);
  const recurringService = new RecurringService({
    taskService,
    taskRepository: repositories.tasks,
    templateRepository: repositories.templates,
    subtaskService,
    generateId,
  });
  let closed = false;
  const statistics = new StatisticsService(repositories.tasks);
  const query = new TaskQueryService(repositories.tasks);
  return {
    dataDir,
    connection,
    repositories,
    taskService,
    subtaskService,
    recurringService,
    query,
    statistics,
    summaryService: new SummaryService({ statistics, query }),
    tagService: new TagService(repositories.tags),
    backupService: new BackupService(repositories.tasks, {
      settingsRepository: repositories.settings,
      resourceRepository: repositories.resources,
      appVersion: readPackageVersion(),
    }),
    withTransaction: (fn, mode) => withTransaction(connection, fn, mode),
    // DatabaseSync.close() 重复调用会抛 ERR_INVALID_STATE；Task 18 的命令
    // 可能提前关闭，runCli 的 finally 不能因此掩盖真实退出码。
    close: () => {
      if (closed) return;
      closed = true;
      connection.db.close();
    },
  };
}
