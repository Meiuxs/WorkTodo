import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 匹配规则（刻意保持简单，避免误报）：
// 1. HTML 标签内的 style 属性：`<` 之后、`>` 之前，属性名 style 前必须有空白，
//    不区分大小写，值是否带引号（双引号、单引号、反引号）均可。
//    这样可以覆盖 `<div style=color:red>`、`<div STYLE="...">`、SVG 属性等，
//    同时不会误报 JS 里的 `const style = '...'` 或 `el.style = ...`。
// 2. 内联 <style> 块：`<style>` 或 `<style ...>`。
// 扫描扩展名与原先一致，并额外覆盖样式表。
const INLINE_STYLE_ATTRIBUTE = /<[^>]*\sstyle\s*=/gi;
const INLINE_STYLE_BLOCK = /<style[\s>]/gi;
const SCANNED_EXTENSIONS = /\.(js|html|css)$/i;

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(entryPath));
    else if (SCANNED_EXTENSIONS.test(entry.name)) files.push(entryPath);
  }
  return files;
}

export async function collectScannedFiles(root) {
  return walk(root);
}

function lineNumberAt(text, index) {
  let line = 1;
  for (let cursor = 0; cursor < index; cursor += 1) {
    if (text.charCodeAt(cursor) === 10) line += 1;
  }
  return line;
}

function findViolationMatches(text) {
  const matches = [];
  for (const pattern of [INLINE_STYLE_ATTRIBUTE, INLINE_STYLE_BLOCK]) {
    for (const match of text.matchAll(pattern)) {
      matches.push({ index: match.index, line: lineNumberAt(text, match.index) });
    }
  }
  return matches.sort((left, right) => left.index - right.index);
}

export async function findInlineStyles(root) {
  const files = await walk(root);
  const violations = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    for (const match of findViolationMatches(text)) {
      violations.push({ file, line: match.line });
    }
  }
  return violations;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = await findInlineStyles(path.join(repoRoot, 'src', 'dashboard'));
  if (violations.length > 0) {
    console.error(`发现内联 style：${violations.map(({ file, line }) => `${file}:${line}`).join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('内联样式检查通过');
  }
}
