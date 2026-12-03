import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { collectScannedFiles, findInlineStyles } from '../../scripts/check-inline-styles.mjs';

async function createFixture(t, files) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'worktodo-inline-style-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [relativePath, content] of Object.entries(files)) {
    const file = path.join(root, relativePath);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, content, 'utf8');
  }
  return root;
}

test('dashboard 源码不允许内联 style 属性', async () => {
  const files = await collectScannedFiles('src/dashboard');
  assert.ok(files.length > 0, '扫描根目录应至少包含一个文件，避免空结果导致检查静默失效');
  const violations = await findInlineStyles('src/dashboard');
  assert.deepEqual(violations, []);
});

test('检查器报告所有内联 style 写法并给出行号', async (t) => {
  const root = await createFixture(t, {
    'double.html': '<div style="color: red"></div>',
    'single.html': "<div style='color: red'></div>",
    'unquoted.html': '<div style=color:red></div>',
    'uppercase.html': '<DIV STYLE="color: red"></DIV>',
    'backtick.js': 'const html = `<div style=\\`color: red\\`></div>`;',
    'template.js': 'const html = `<div style="color: red"></div>`;',
    'nested/core.html': 'line one\nline two\n<span style="color: red"></span>',
    'block.html': '<style>body { color: red; }</style>',
  });

  const violations = await findInlineStyles(root);
  const byFile = (name) => violations.filter((violation) => violation.file === path.join(root, name));

  for (const name of ['double.html', 'single.html', 'unquoted.html', 'uppercase.html', 'backtick.js', 'template.js', 'block.html']) {
    assert.equal(byFile(name).length, 1, `${name} 的内联 style 应被报告`);
  }
  assert.deepEqual(byFile('nested/core.html').map((violation) => violation.line), [3]);
});

test('检查器不会误报普通代码中的 style 变量、属性赋值与 data-style', async (t) => {
  const root = await createFixture(t, {
    'clean.js': [
      "const style = 'color: red';",
      "element.style = 'color: red';",
      'element.style.setProperty("--bar-height", "10%");',
      "const dataStyle = 'style=\"x\"';",
    ].join('\n'),
    'clean.html': '<div data-style="color: red" class="style-helper"></div>',
    'clean.css': '.list-style { list-style: none; }',
  });

  assert.deepEqual(await findInlineStyles(root), []);
});

test('检查器扫描 .js、.html 与 .css 文件', async (t) => {
  const root = await createFixture(t, {
    'one.js': 'const value = 1;',
    'two.html': '<div></div>',
    'three.css': '.example { color: red; }',
  });

  const files = await collectScannedFiles(root);
  assert.deepEqual(
    files.map((file) => path.basename(file)).sort(),
    ['one.js', 'three.css', 'two.html'],
  );
});
