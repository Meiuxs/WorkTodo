import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildZip, collectFiles } from './zip.mjs';

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(scriptDirectory, '..');
const manifestPath = path.join(repoRoot, 'manifest.json');
const distDirectory = path.join(repoRoot, 'dist');

const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
  throw new Error('manifest.json must contain a three-part semantic version.');
}

const files = ['manifest.json', ...await collectFiles(repoRoot, 'src')];
const entries = await Promise.all(files.map(async (name) => ({
  name, data: await readFile(path.join(repoRoot, name)),
})));
const archivePath = path.join(distDirectory, `WorkTodo-v${manifest.version}.zip`);
const bytes = await buildZip({ repoRoot, entries, outputPath: archivePath });
console.log(`Created extension package: ${archivePath} (${bytes.toLocaleString('en-US')} bytes)`);
