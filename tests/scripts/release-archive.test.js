import assert from 'node:assert/strict';
import test from 'node:test';

import {
  archiveFileNames,
  archiveMatches,
  artifactFileNames,
  assertSemanticVersion,
  formatSha256Sums,
  parseSha256Sums,
} from '../../scripts/release-archive-lib.mjs';

test('artifactFileNames 按版本生成三个离线包文件名', () => {
  assert.deepEqual(artifactFileNames('2.2.1'), {
    extension: 'WorkTodo-v2.2.1.zip',
    server: 'WorkTodo-Server-v2.2.1.zip',
    npm: 'worktodo-v2.2.1.tgz',
  });
});

test('archiveFileNames 包含三个包与两个元数据文件', () => {
  assert.deepEqual(archiveFileNames('2.2.1'), [
    'WorkTodo-v2.2.1.zip',
    'WorkTodo-Server-v2.2.1.zip',
    'worktodo-v2.2.1.tgz',
    'SHA256SUMS',
    'build-info.json',
  ]);
});

test('formatSha256Sums 与 parseSha256Sums 往返一致', () => {
  const entries = [
    { name: 'a.zip', sha256: 'a'.repeat(64) },
    { name: 'b.tgz', sha256: 'b'.repeat(64) },
  ];
  const text = formatSha256Sums(entries);
  assert.equal(text, `${'a'.repeat(64)}  a.zip\n${'b'.repeat(64)}  b.tgz\n`);
  assert.deepEqual(parseSha256Sums(text), entries);
});

test('parseSha256Sums 拒绝损坏或非小写十六进制的行', () => {
  assert.throws(() => parseSha256Sums(`${'A'.repeat(64)}  a.zip\n`), /SHA256SUMS/);
  assert.throws(() => parseSha256Sums('not-a-hash  a.zip\n'), /SHA256SUMS/);
  assert.throws(() => parseSha256Sums('\n'), /SHA256SUMS/);
});

test('parseSha256Sums 接受 Git 在 Windows 上转换出的 CRLF 行尾', () => {
  const entries = [{ name: 'a.zip', sha256: 'a'.repeat(64) }];
  const text = `${'a'.repeat(64)}  a.zip\r\n`;
  assert.deepEqual(parseSha256Sums(text), entries);
});

test('assertSemanticVersion 只接受三段式数字版本', () => {
  assert.equal(assertSemanticVersion('2.2.1'), '2.2.1');
  assert.throws(() => assertSemanticVersion('2.2'), /三段式/);
  assert.throws(() => assertSemanticVersion('v2.2.1'), /三段式/);
  assert.throws(() => assertSemanticVersion('2.2.1/../../x'), /三段式/);
});

test('archiveMatches 只在归档目录内容与期望完全一致时返回 true', () => {
  const version = '2.3.0';
  const names = artifactFileNames(version);
  const files = Object.values(names).map((name, index) => ({
    name,
    size: index + 1,
    sha256: String(index + 1).repeat(64),
  }));
  const sums = files.map(({ name, sha256 }) => ({ name, sha256 }));
  const buildInfo = { version, files };
  const entries = archiveFileNames(version);
  const base = { version, entries, sums, buildInfo, files };

  assert.equal(archiveMatches(base), true);
  assert.equal(archiveMatches({ ...base, entries: entries.slice(1) }), false);
  assert.equal(archiveMatches({ ...base, entries: [...entries, 'extra.txt'] }), false);
  assert.equal(archiveMatches({
    ...base,
    files: files.map((file, index) => index === 0 ? { ...file, sha256: 'f'.repeat(64) } : file),
  }), false);
  assert.equal(archiveMatches({ ...base, buildInfo: { ...buildInfo, version: '2.3.1' } }), false);
});
