import { TaskRepository } from '../data/task-repository.js';
import { RecurringTemplateRepository } from '../data/recurring-template-repository.js';
import { TagRepository } from '../data/tag-repository.js';
import { SettingsRepository } from '../data/settings-repository.js';
import { ResourceRepository } from '../data/resource-repository.js';
import { TaskService } from '../services/task-service.js';
import { TagService } from '../services/tag-service.js';
import { SubtaskService } from '../services/subtask-service.js';
import { TaskQueryService } from '../services/task-query-service.js';
import { StatisticsService } from '../services/statistics-service.js';
import { SummaryService } from '../services/summary-service.js';
import { BackupService } from '../services/backup-service.js';
import { CsvExportService } from '../services/csv-service.js';
import { RecurringService } from '../services/recurring-service.js';
import { ResourceService } from '../services/resource-service.js';
import { generateId } from '../shared/ids.js';
import { mountDashboard } from './app.js';

const repository = new TaskRepository();
const settingsRepository = new SettingsRepository();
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

mountDashboard({
  services: {
    taskService,
    subtaskService,
    recurringService,
    query,
    statistics,
    summaryService: new SummaryService({ statistics, query }),
    resourceService: new ResourceService(resourceRepository),
    settingsRepository,
    backupService,
    csvService: new CsvExportService(),
    tagService: new TagService(new TagRepository()),
  },
  runtime: {
    getVersion: () => chrome.runtime.getManifest().version,
    notifyTaskChanged: (taskId) => chrome.runtime.sendMessage({ type: 'TASK_CHANGED', taskId }),
    onExternalChange: (handler) => chrome.runtime.onMessage.addListener((message) => handler(message)),
    capabilities: {
      referenceFiles: true,
      badges: true,
      resources: true,
      welcome: true,
      views: ['today', 'tomorrow', 'week', 'month', 'inbox', 'resources', 'all', 'completed', 'trash', 'history', 'settings'],
      settingsSections: ['appearance', 'data', 'categories', 'tags', 'shortcuts', 'danger'],
    },
  },
});
