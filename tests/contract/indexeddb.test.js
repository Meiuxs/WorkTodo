import { registerRepositoryContract } from './repository-suite.js';
import { IndexedDbFake, installIdbKeyRange } from '../helpers/fake-indexed-db.js';
import { InMemoryStorageArea } from '../helpers/fakes.js';
import { TaskRepository } from '../../src/data/task-repository.js';
import { TagRepository } from '../../src/data/tag-repository.js';
import { RecurringTemplateRepository } from '../../src/data/recurring-template-repository.js';
import { ResourceRepository } from '../../src/data/resource-repository.js';
import { SettingsRepository } from '../../src/data/settings-repository.js';

installIdbKeyRange();

registerRepositoryContract({
  label: 'IndexedDB',
  createRepositories: async () => {
    const database = new IndexedDbFake();
    return {
      tasks: new TaskRepository(database),
      tags: new TagRepository(database),
      templates: new RecurringTemplateRepository(database),
      resources: new ResourceRepository(database),
      settings: new SettingsRepository(new InMemoryStorageArea()),
    };
  },
});
