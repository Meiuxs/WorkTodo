import { createHttpRepositories } from '../data/http-repository.js';
import { TaskService } from '../services/task-service.js';
import { TagService } from '../services/tag-service.js';
import { SubtaskService } from '../services/subtask-service.js';
import { TaskQueryService } from '../services/task-query-service.js';
import { StatisticsService } from '../services/statistics-service.js';
import { SummaryService } from '../services/summary-service.js';
import { RecurringService } from '../services/recurring-service.js';
import { ResourceService } from '../services/resource-service.js';
import { BackupService } from '../services/backup-service.js';
import { generateId } from '../shared/ids.js';
import { mountDashboard } from '../dashboard/app.js';

async function loadConfig() {
  const response = await fetch('/api/v1/config', { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取服务器配置');
  return response.json();
}

async function main() {
  const config = await loadConfig();
  const repositories = createHttpRepositories({
    baseUrl: location.origin,
    getConfig: loadConfig,
  });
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
  const channel = new BroadcastChannel('worktodo');

  mountDashboard({
    services: {
      taskService,
      subtaskService,
      recurringService,
      query,
      statistics,
      summaryService: new SummaryService({ statistics, query }),
      tagService: new TagService(repositories.tags),
      resourceService: new ResourceService(repositories.resources),
      settingsRepository: repositories.settings,
      backupService: new BackupService(repositories.tasks, {
        settingsRepository: repositories.settings,
        resourceRepository: repositories.resources,
        appVersion: config.version,
      }),
      csvService: null,
    },
    runtime: {
      getVersion: () => config.version,
      notifyTaskChanged: (taskId) => channel.postMessage({ type: 'TASK_CHANGED', taskId }),
      onExternalChange: (handler) => {
        channel.onmessage = (event) => handler(event.data);
        const refresh = () => handler({ type: 'TASK_CHANGED', taskId: null });
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') refresh();
        });
      },
      capabilities: {
        referenceFiles: false,
        badges: false,
        resources: true,
        welcome: false,
        serverData: true,
        views: ['today', 'tomorrow', 'week', 'month', 'inbox', 'resources', 'all', 'completed', 'trash', 'history', 'settings'],
        settingsSections: ['appearance', 'categories', 'tags', 'shortcuts'],
      },
    },
  });
}

main().catch((error) => {
  console.error(error);
  const app = document.querySelector('.app');
  if (app !== null) app.hidden = false;
  const section = document.createElement('section');
  section.className = 'view-section view-section--panel';
  const heading = document.createElement('h2');
  heading.textContent = '工作台没有加载成功';
  const message = document.createElement('p');
  message.textContent = error?.message ?? '请刷新页面重试。';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试';
  retry.addEventListener('click', () => location.reload());
  section.append(heading, message, retry);
  document.querySelector('#view-root')?.replaceChildren(section);
});
