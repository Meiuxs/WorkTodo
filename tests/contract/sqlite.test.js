import { after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { createSqliteRepositories } from '../../server/storage/sqlite/index.js';
import { registerRepositoryContract } from './repository-suite.js';

const opened = [];
const directories = [];

after(async () => {
  for (const connection of opened) connection.db.close();
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
});

registerRepositoryContract({
  label: 'SQLite',
  createRepositories: async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-contract-'));
    directories.push(dataDir);
    const connection = await openDatabase({ dataDir });
    opened.push(connection);
    return createSqliteRepositories({ connection });
  },
});
