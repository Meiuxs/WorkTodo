import assert from 'node:assert/strict';
import test from 'node:test';

import {
  archiveFileNames,
  artifactFileNames,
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
