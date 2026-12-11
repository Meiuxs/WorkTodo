import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  archiveMatches,
  artifactFileNames,
  assertSemanticVersion,
  formatSha256Sums,
  parseSha256Sums,
} from './release-archive-lib.mjs';

const run = promisify(execFile);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function git(args) {
  const { stdout } = await run('git', args, { cwd: repoRoot });
  return stdout;
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const packageJson = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
if (packageJson.version !== manifest.version) {
  throw new Error(`package.json 版本 ${packageJson.version} 与 manifest.json 版本 ${manifest.version} 不一致。`);
}
const version = assertSemanticVersion(manifest.version);

const existingTag = (await git(['tag', '--list', `v${version}`])).trim();
if (existingTag !== '') {
  throw new Error(`版本 v${version} 已打 tag，不能覆盖归档；请先升级 manifest.json 版本号。`);
}

const distDirectory = path.join(repoRoot, 'dist');
const names = artifactFileNames(version);
const artifacts = [];
const missing = [];
for (const [role, name] of Object.entries(names)) {
  const filePath = path.join(distDirectory, name);
  try {
    const data = await readFile(filePath);
    const info = await stat(filePath);
    artifacts.push({ role, name, size: info.size, sha256: sha256(data), data });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    missing.push(name);
  }
}
if (missing.length > 0) {
  throw new Error(`dist/ 缺少离线包：${missing.join('、')}；请先运行 npm run package:all。`);
}

const releaseRoot = path.join(repoRoot, 'release');
const targetDirectory = path.join(releaseRoot, `v${version}`);
const sums = artifacts.map(({ name, sha256: hash }) => ({ name, sha256: hash }));

let existingArchive = null;
try {
  const entries = await readdir(targetDirectory);
  const existingSums = parseSha256Sums(await readFile(path.join(targetDirectory, 'SHA256SUMS'), 'utf8'));
  const existingBuildInfo = JSON.parse(await readFile(path.join(targetDirectory, 'build-info.json'), 'utf8'));
  const existingFiles = [];
  for (const name of Object.values(names)) {
    const filePath = path.join(targetDirectory, name);
    const data = await readFile(filePath);
    const info = await stat(filePath);
    existingFiles.push({ name, size: info.size, sha256: sha256(data) });
  }
  existingArchive = {
    version,
    entries,
    sums: existingSums,
    buildInfo: existingBuildInfo,
    files: existingFiles,
  };
} catch (error) {
  if (error.code !== 'ENOENT') {
    console.warn(`现有归档不完整，将重建：${error.message}`);
  }
}

if (existingArchive !== null && archiveMatches(existingArchive)) {
  console.log(`release/v${version} 已是最新`);
  process.exit(0);
}

const status = await git(['status', '--porcelain']);
const worktreeDirty = status
  .split('\n')
  .filter((line) => line !== '')
  .some((line) => {
    const filePath = line.slice(3).replaceAll('\\', '/');
    return !filePath.startsWith('dist/') && !filePath.startsWith('release/');
  });

const buildInfo = {
  version,
  builtAt: new Date().toISOString(),
  git: {
    commit: (await git(['rev-parse', 'HEAD'])).trim(),
    commitShort: (await git(['rev-parse', '--short=7', 'HEAD'])).trim(),
    worktreeDirty,
  },
  node: process.version,
  files: artifacts.map(({ name, size, sha256: hash }) => ({ name, size, sha256: hash })),
};

const stagingDirectory = path.join(releaseRoot, `.staging-v${version}`);
await rm(stagingDirectory, { recursive: true, force: true });
await mkdir(stagingDirectory, { recursive: true });
for (const { name, data } of artifacts) {
  await writeFile(path.join(stagingDirectory, name), data);
}
await writeFile(
  path.join(stagingDirectory, 'SHA256SUMS'),
  formatSha256Sums(sums),
  'utf8',
);
await writeFile(
  path.join(stagingDirectory, 'build-info.json'),
  `${JSON.stringify(buildInfo, null, 2)}\n`,
  'utf8',
);

await rm(targetDirectory, { recursive: true, force: true });
await rename(stagingDirectory, targetDirectory);
console.log(`Archived release: release/v${version} (${artifacts.length} packages)`);
