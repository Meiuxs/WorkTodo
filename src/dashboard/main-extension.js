import { TaskRepository } from '../data/task-repository.js';
import { RecurringTemplateRepository } from '../data/recurring-template-repository.js';
import { TagRepository } from '../data/tag-repository.js';
import { SettingsRepository } from '../data/settings-repository.js';
import { ResourceRepository } from '../data/resource-repository.js';
import { SnapshotRepository } from '../data/snapshot-repository.js';
import { SnapshotService } from '../services/snapshot-service.js';
import { TaskService } from '../services/task-service.js';
import { TagService } from '../services/tag-service.js';
import { SubtaskService } from '../services/subtask-service.js';
import { TaskQueryService } from '../services/task-query-service.js';
import { StatisticsService } from '../services/statistics-service.js';
import { SummaryService } from '../services/summary-service.js';
import { AiSummaryService } from '../services/ai-summary-service.js';
import { AiError, aiOrigin, requestAiCompletion } from '../services/ai-provider.js';
import { BackupService } from '../services/backup-service.js';
import { CsvExportService } from '../services/csv-service.js';
import { RecurringService } from '../services/recurring-service.js';
import { ResourceService } from '../services/resource-service.js';
import { generateId } from '../shared/ids.js';
import { mountDashboard } from './app.js';

const repository = new TaskRepository();
const settingsRepository = new SettingsRepository();

/* 可选 AI 服务只请求用户配置的那个源：权限在设置页由用户点击授予，
   生成时只做 contains 检查，不在后台或页面加载时偷偷请求。 */
async function requestAiAccess(baseUrl) {
  if (typeof chrome === 'undefined' || !chrome.permissions?.request) return true;
  const origin = aiOrigin({ baseUrl });
  return chrome.permissions.request({ origins: [`${origin}/*`] });
}

async function ensureAiAccess(baseUrl) {
  if (typeof chrome === 'undefined' || !chrome.permissions?.contains) return true;
  const origin = aiOrigin({ baseUrl });
  return chrome.permissions.contains({ origins: [`${origin}/*`] });
}

const aiSummaryService = new AiSummaryService({
  getConfig: async () => (await settingsRepository.getSettings() ?? {}).aiSummary,
  transport: async ({ config, messages, signal }) => {
    if ((await ensureAiAccess(config.baseUrl)) !== true) {
      throw new AiError('还没有授权访问这个 AI 服务地址。请到「设置 → AI 总结」重新保存配置并授权。');
    }
    return requestAiCompletion({ config, messages, signal });
  },
});
const taskService = new TaskService(repository);
const subtaskService = new SubtaskService(taskService, repository);
const recurringService = new RecurringService({
  taskService,
  taskRepository: repository,
  templateRepository: new RecurringTemplateRepository(),
  subtaskService,
  generateId,
});
const query = new TaskQueryService(repository);
const statistics = new StatisticsService(repository);
const resourceRepository = new ResourceRepository();
const backupService = new BackupService(repository, {
  settingsRepository,
  resourceRepository,
  appVersion: chrome.runtime.getManifest().version,
});
const snapshotService = new SnapshotService({
  backupService,
  repository: new SnapshotRepository(),
  generateId,
  appVersion: chrome.runtime.getManifest().version,
});

mountDashboard({
  services: {
    taskService,
    subtaskService,
    recurringService,
    query,
    statistics,
    summaryService: new SummaryService({ statistics, query }),
    aiSummaryService,
    resourceService: new ResourceService(resourceRepository),
    settingsRepository,
    backupService,
    snapshotService,
    csvService: new CsvExportService(),
    tagService: new TagService(new TagRepository()),
  },
  runtime: {
    getVersion: () => chrome.runtime.getManifest().version,
    requestAiAccess,
    notifyTaskChanged: (taskId) => chrome.runtime.sendMessage({ type: 'TASK_CHANGED', taskId }),
    onExternalChange: (handler) => chrome.runtime.onMessage.addListener((message) => handler(message)),
    capabilities: {
      referenceFiles: true,
      badges: true,
      resources: true,
      welcome: true,
      reminders: true,
      snapshots: true,
      aiSummary: true,
      views: ['today', 'tomorrow', 'week', 'month', 'inbox', 'resources', 'all', 'completed', 'trash', 'history', 'settings'],
      settingsSections: ['appearance', 'reminders', 'ai', 'data', 'categories', 'tags', 'shortcuts', 'danger'],
    },
  },
});
