import { createHash } from 'node:crypto';
import { readFile, readdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  archiveFileNames,
  artifactFileNames,
  assertSemanticVersion,
  parseSha256Sums,
} from './release-archive-lib.mjs';

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const packageJson = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
if (packageJson.version !== manifest.version) {
  throw new Error(`package.json 版本 ${packageJson.version} 与 manifest.json 版本 ${manifest.version} 不一致。`);
}
const version = assertSemanticVersion(manifest.version);
const directory = path.join(repoRoot, 'release', `v${version}`);

let entries;
try {
  entries = await readdir(directory);
} catch (error) {
  if (error.code === 'ENOENT') {
    throw new Error(`当前版本 v${version} 尚未归档（历史版本不回填）；下次执行 npm run release:archive 后可用此命令复核。`);
  }
  throw error;
}

const expected = archiveFileNames(version).sort();
const actual = [...entries].sort();
const missing = expected.filter((name) => !actual.includes(name));
const extra = actual.filter((name) => !expected.includes(name));
if (missing.length > 0 || extra.length > 0) {
  const details = [
    missing.length > 0 ? `缺少 ${missing.join('、')}` : '',
    extra.length > 0 ? `多出 ${extra.join('、')}` : '',
  ].filter((item) => item !== '').join('；');
  throw new Error(`release/v${version} 文件清单不符合预期：${details}。`);
}

const sums = parseSha256Sums(await readFile(path.join(directory, 'SHA256SUMS'), 'utf8'));
const artifactNames = Object.values(artifactFileNames(version));
if (sums.length !== artifactNames.length) {
  throw new Error(`SHA256SUMS 应包含 ${artifactNames.length} 个包，实际为 ${sums.length} 个。`);
}
for (const name of artifactNames) {
  if (!sums.some((entry) => entry.name === name)) {
    throw new Error(`SHA256SUMS 缺少 ${name}。`);
  }
}

const buildInfo = JSON.parse(await readFile(path.join(directory, 'build-info.json'), 'utf8'));
if (buildInfo.version !== version) {
  throw new Error(`build-info.json 版本 ${buildInfo.version} 与 manifest.json 版本 ${version} 不一致。`);
}
if (!Array.isArray(buildInfo.files) || buildInfo.files.length !== artifactNames.length) {
  throw new Error('build-info.json 的文件记录不完整。');
}

for (const name of artifactNames) {
  const filePath = path.join(directory, name);
  const data = await readFile(filePath);
  const info = await stat(filePath);
  const hash = sha256(data);
  const sumEntry = sums.find((entry) => entry.name === name);
  if (sumEntry.sha256 !== hash) {
    throw new Error(`SHA256SUMS 与 ${name} 的实际哈希不一致。`);
  }
  const infoEntry = buildInfo.files.find((entry) => entry.name === name);
  if (infoEntry === undefined) {
    throw new Error(`build-info.json 缺少 ${name} 的记录。`);
  }
  if (infoEntry.sha256 !== hash) {
    throw new Error(`build-info.json 与 ${name} 的实际哈希不一致。`);
  }
  if (infoEntry.size !== info.size) {
    throw new Error(`build-info.json 与 ${name} 的实际大小不一致。`);
  }
}

console.log(`Release archive verified: release/v${version} (${artifactNames.length} packages)`);
