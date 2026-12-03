import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createServerApp } from '../../server/app.js';
import { createHttpRepositories } from '../../src/data/http-repository.js';
import { registerRepositoryContract } from './repository-suite.js';

async function createHttpTestRepositories() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-http-contract-'));
  const app = await createServerApp({ dataDir });
  try {
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
  const port = app.instance.server.address().port;
  const repositories = createHttpRepositories({
    baseUrl: `http://127.0.0.1:${port}`,
    getConfig: async () => ({ token: app.instance.token }),
  });
  repositories.dispose = async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  };
  return repositories;
}

registerRepositoryContract({ label: 'HTTP', createRepositories: createHttpTestRepositories });
