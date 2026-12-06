import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readZipEntries } from './zip.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const archivePath = path.join(repoRoot, 'dist', `WorkTodo-Server-v${manifest.version}.zip`);
const entries = readZipEntries(await readFile(archivePath));
const names = new Set(entries.map(({ name }) => name));

for (const required of ['package.json', 'cli/main.js', 'mcp/main.js', 'server/main.js', 'src/dashboard/index.html', 'docs/cli-mcp-tutorial.md']) {
  if (!names.has(required)) throw new Error(`服务器包缺少 ${required}`);
}
const forbidden = [...names].filter((name) => /^(tests|dist|node_modules)\//.test(name) || /\.spec\.js$/.test(name));
if (forbidden.length > 0) throw new Error(`服务器包包含禁止条目：${forbidden.join(', ')}`);
const outside = [...names].filter((name) => !/^(server|cli|mcp|src)\//.test(name)
  && !['package.json', 'LICENSE', 'README.md', 'docs/cli-mcp-tutorial.md'].includes(name));
if (outside.length > 0) throw new Error(`服务器包包含 allowlist 之外的条目：${outside.join(', ')}`);

const byName = new Map(entries.map((entry) => [entry.name, entry.data.toString('utf8')]));
const packaged = JSON.parse(byName.get('package.json'));
if (packaged.version !== manifest.version) {
  throw new Error(`package.json 版本 ${packaged.version} 与 manifest ${manifest.version} 不一致`);
}
if (packaged.bin?.worktodo !== 'cli/main.js') throw new Error('package.json bin.worktodo 必须指向 cli/main.js');
if (packaged.engines?.node !== '>=24') throw new Error('package.json engines.node 必须是 >=24');
if (!byName.get('cli/main.js').startsWith('#!/usr/bin/env node')) {
  throw new Error('cli/main.js 缺少 node shebang');
}
console.log(`Server package verified: WorkTodo-Server-v${manifest.version}.zip (${entries.length} files)`);
