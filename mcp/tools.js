import { createQueryTools } from './tools/query.js';
import { createWriteTools } from './tools/write.js';

export function createTools({ services }) {
  return [...createQueryTools({ services }), ...createWriteTools({ services })];
}
