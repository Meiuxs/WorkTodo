import assert from 'node:assert/strict';
import test from 'node:test';

import { collectJavaScriptFiles } from '../../scripts/check-syntax.mjs';

test('语法检查工具递归收集 JavaScript 文件并按路径排序', async () => {
  const files = await collectJavaScriptFiles(new URL('../../src/', import.meta.url));

  assert.ok(files.length > 0);
  assert.deepEqual(files, [...files].sort());
  assert.ok(files.some((file) => file.replaceAll('\\', '/').endsWith('dashboard/task-list.js')));
  assert.ok(files.every((file) => file.endsWith('.js')));
});

import { readFile } from 'node:fs/promises';
import path from 'node:path';

test('package.json 与 manifest.json 版本一致且要求 Node 24', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(pkg.version, manifest.version);
  assert.match(pkg.engines.node, />=\s*24/);
  assert.equal(pkg.bin.worktodo, 'cli/main.js');
});
