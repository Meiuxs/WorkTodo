import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(entryPath));
    else if (/\.(js|html)$/.test(entry.name)) files.push(entryPath);
  }
  return files;
}

export async function findInlineStyles(root) {
  const files = await walk(root);
  const violations = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    if (/style\s*=\s*["'`]/.test(text)) violations.push(file);
  }
  return violations;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = await findInlineStyles(path.join(repoRoot, 'src', 'dashboard'));
  if (violations.length > 0) {
    console.error(`发现内联 style：${violations.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('内联样式检查通过');
  }
}
