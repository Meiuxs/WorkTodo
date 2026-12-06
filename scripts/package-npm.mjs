import { cp, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runNpm } from './npm-run.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const version = manifest.version;
const distDir = path.join(repoRoot, 'dist');
const stagingDir = path.join(distDir, '.npm-staging');
const tutorial = 'docs/cli-mcp-tutorial.md';

const RUNTIME_DIRECTORIES = ['cli', 'mcp', 'server', 'src'];
const ROOT_FILES = ['LICENSE', 'README.md'];
const REQUIRED_FILES = [
  'package.json',
  'LICENSE',
  'README.md',
  tutorial,
  'cli/main.js',
  'mcp/main.js',
  'server/main.js',
];

function isAllowedFile(name) {
  if (name === 'package.json' || name === 'LICENSE' || name === 'README.md') return true;
  if (name === tutorial) return true;
  return RUNTIME_DIRECTORIES.some((directory) => name.startsWith(`${directory}/`));
}

await rm(stagingDir, { recursive: true, force: true });
await mkdir(stagingDir, { recursive: true });
for (const directory of RUNTIME_DIRECTORIES) {
  await cp(path.join(repoRoot, directory), path.join(stagingDir, directory), { recursive: true });
}
for (const file of ROOT_FILES) {
  await cp(path.join(repoRoot, file), path.join(stagingDir, file));
}
await mkdir(path.join(stagingDir, 'docs'), { recursive: true });
await cp(path.join(repoRoot, tutorial), path.join(stagingDir, tutorial));

const packageJson = {
  name: 'worktodo',
  version,
  description: 'WorkTodo 本地任务管理：CLI、stdio MCP 与本地 Web 服务',
  type: 'module',
  license: 'Apache-2.0',
  engines: { node: '>=24' },
  bin: { worktodo: 'cli/main.js' },
  files: ['cli/', 'mcp/', 'server/', 'src/', 'docs/cli-mcp-tutorial.md', 'LICENSE', 'README.md'],
  keywords: ['tasks', 'todo', 'cli', 'mcp', 'offline'],
};
await writeFile(path.join(stagingDir, 'package.json'), `${JSON.stringify(packageJson, null, 2)}\n`, 'utf8');

let packResult;
try {
  packResult = JSON.parse(await runNpm(['pack', '--json', '--pack-destination', distDir], { cwd: stagingDir }));
} finally {
  await rm(stagingDir, { recursive: true, force: true });
}

const packed = packResult[0];
if (packed === undefined) throw new Error('npm pack 没有返回包信息');
const files = packed.files.map((file) => file.path);
for (const name of files) {
  if (!isAllowedFile(name)) throw new Error(`离线包包含未允许的文件：${name}`);
  if (/(^|\/)(tests?|node_modules|dist|\.git)(\/|$)/.test(name)) {
    throw new Error(`离线包包含开发文件：${name}`);
  }
}
for (const name of REQUIRED_FILES) {
  if (!files.includes(name)) throw new Error(`离线包缺少文件：${name}`);
}

const packedPath = path.join(distDir, packed.filename);
const outputPath = path.join(distDir, `worktodo-v${version}.tgz`);
await rename(packedPath, outputPath);
const { size } = await stat(outputPath);
console.log(`Created npm package: ${outputPath} (${files.length} files, ${size.toLocaleString('en-US')} bytes)`);
console.log('Install offline with: npm install -g --offline <path-to-tgz>');
