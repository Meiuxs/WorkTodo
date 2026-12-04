import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function readPackageVersion() {
  const file = fileURLToPath(new URL('../../package.json', import.meta.url));
  return JSON.parse(readFileSync(file, 'utf8')).version;
}
