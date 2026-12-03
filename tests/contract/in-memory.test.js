import { registerRepositoryContract } from './repository-suite.js';
import {
  InMemoryRecurringTemplateRepository,
  InMemoryResourceRepository,
  InMemoryStorageArea,
  InMemoryTagRepository,
  InMemoryTaskRepository,
} from '../helpers/fakes.js';
import { SettingsRepository } from '../../src/data/settings-repository.js';

registerRepositoryContract({
  label: 'InMemory',
  createRepositories: async () => {
    const tasks = new InMemoryTaskRepository();
    return {
      tasks,
      tags: new InMemoryTagRepository([], { taskRepository: tasks }),
      templates: new InMemoryRecurringTemplateRepository([], tasks),
      resources: new InMemoryResourceRepository(),
      settings: new SettingsRepository(new InMemoryStorageArea()),
    };
  },
});
