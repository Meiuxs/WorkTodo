import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildZip, collectFiles } from './zip.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const entries = [];
for (const root of ['server', 'cli', 'mcp', 'src']) {
  try {
    for (const name of await collectFiles(repoRoot, root)) {
      entries.push({ name, data: await readFile(path.join(repoRoot, name)) });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
for (const name of ['LICENSE', 'README.md', 'docs/cli-mcp-tutorial.md']) {
  entries.push({ name, data: await readFile(path.join(repoRoot, name)) });
}
entries.push({
  name: 'package.json',
  data: Buffer.from(JSON.stringify({
    name: 'worktodo-server',
    version: manifest.version,
    private: true,
    type: 'module',
    engines: { node: '>=24' },
    bin: { worktodo: 'cli/main.js' },
  }, null, 2)),
});
const outputPath = path.join(repoRoot, 'dist', `WorkTodo-Server-v${manifest.version}.zip`);
const bytes = await buildZip({ repoRoot, entries, outputPath });
console.log(`Created server package: ${outputPath} (${bytes.toLocaleString('en-US')} bytes)`);
