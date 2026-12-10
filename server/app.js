import { fileURLToPath } from 'node:url';

import { openDatabase, withTransaction } from './storage/sqlite/connection.js';
import { createSqliteRepositories } from './storage/sqlite/index.js';
import { createHttpServer } from './http/server.js';
import { createCommandHandler } from './http/command.js';
import { createBackupHandler } from './http/backup.js';
import { createAiHandler, createAiModelsHandler } from './http/ai.js';
import { createRedactingSettingsRepository } from './http/settings.js';
import { createSerialQueue } from './http/serial-queue.js';
import { readPackageVersion } from './runtime/version.js';
import { TaskService } from '../src/services/task-service.js';
import { SubtaskService } from '../src/services/subtask-service.js';
import { RecurringService } from '../src/services/recurring-service.js';
import { TaskQueryService } from '../src/services/task-query-service.js';
import { StatisticsService } from '../src/services/statistics-service.js';
import { SummaryService } from '../src/services/summary-service.js';
import { TagService } from '../src/services/tag-service.js';
import { ResourceService } from '../src/services/resource-service.js';
import { BackupService } from '../src/services/backup-service.js';
import { generateId } from '../src/shared/ids.js';

/**
 * 装配服务器应用：打开 SQLite（服务器模式）、构建仓储与服务、创建 HTTP 实例。
 * 只创建 HTTP server，不调用 listen，绑定地址由 main.js 决定。
 */
export async function createServerApp({ dataDir, version = readPackageVersion() }) {
  const connection = await openDatabase({ dataDir, isServer: true });
  try {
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
    const query = new TaskQueryService(repositories.tasks);
    const statistics = new StatisticsService(repositories.tasks);
    const services = {
      taskService,
      subtaskService,
      recurringService,
      query,
      statistics,
      summaryService: new SummaryService({ statistics, query }),
      tagService: new TagService(repositories.tags),
      resourceService: new ResourceService(repositories.resources),
      backupService: new BackupService(repositories.tasks, {
        settingsRepository: repositories.settings,
        resourceRepository: repositories.resources,
        appVersion: version,
      }),
      repositories,
      withTransaction: (fn, mode) => withTransaction(connection, fn, mode),
    };
    const queue = createSerialQueue();
    const commandHandler = createCommandHandler({
      repositories: {
        ...repositories,
        settings: createRedactingSettingsRepository(repositories.settings),
      },
      generateId,
      now: () => new Date().toISOString(),
      queue,
    });
    const aiHandler = createAiHandler({ settingsRepository: repositories.settings });
    const aiModelsHandler = createAiModelsHandler({ settingsRepository: repositories.settings });
    const backupHandler = createBackupHandler({
      backupService: services.backupService,
      queue,
      withTransaction: services.withTransaction,
    });
    const instance = createHttpServer({
      repositories,
      version,
      staticRoot: fileURLToPath(new URL('../src/', import.meta.url)),
      commandHandler,
      backupHandler,
      aiHandler,
      aiModelsHandler,
    });

    let closed = false;
    async function close() {
      if (closed) return;
      closed = true;
      try {
        await instance.close();
      } finally {
        try { connection.db.close(); } catch {}
      }
    }

    return { instance, connection, repositories, services, close };
  } catch (error) {
    // 打开数据库之后的任何装配失败都必须关闭句柄，否则 Windows 上会锁住数据库文件。
    try { connection.db.close(); } catch {}
    throw error;
  }
}
