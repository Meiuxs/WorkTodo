import { SqliteTaskRepository } from './task-repository.js';
import { SqliteTagRepository } from './tag-repository.js';
import { SqliteTemplateRepository } from './template-repository.js';
import { SqliteSettingsRepository } from './settings-repository.js';
import { SqliteResourceRepository } from './resource-repository.js';

export function createSqliteRepositories({ connection }) {
  const tasks = new SqliteTaskRepository({ connection });
  return {
    tasks,
    tags: new SqliteTagRepository({ connection }),
    templates: new SqliteTemplateRepository({ connection, taskRepository: tasks }),
    resources: new SqliteResourceRepository({ connection }),
    settings: new SqliteSettingsRepository({ connection }),
  };
}
