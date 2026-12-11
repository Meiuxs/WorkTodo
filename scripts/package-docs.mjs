import { copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDirectory = path.join(repoRoot, 'dist');

/* 使用文档与压缩包并列放在 dist/，方便把整个目录拷到受限环境。
   README 中的 docs/cli-mcp-tutorial.md 链接在 dist/ 下仍然成立；
   扩展 ZIP 本身仍只包含 manifest.json 与 src/。 */
const files = [
  ['README.md', 'README.md'],
  ['docs/cli-mcp-tutorial.md', 'docs/cli-mcp-tutorial.md'],
  ['LICENSE', 'LICENSE'],
];

await mkdir(path.join(distDirectory, 'docs'), { recursive: true });
for (const [source, target] of files) {
  await copyFile(path.join(repoRoot, source), path.join(distDirectory, target));
}

console.log(`Copied usage docs to dist: ${files.map(([, target]) => target).join(', ')}`);
