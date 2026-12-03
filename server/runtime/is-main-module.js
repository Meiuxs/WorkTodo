import { realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// 包管理器与全局安装通过符号链接调用入口（例如 node_modules/.bin/worktodo）。
// Node 会把 import.meta.url 解析成真实路径，而 process.argv[1] 仍是用户调用的
// 链接路径，因此必须比较两侧的 realpath，否则主模块判断永远为 false。
function realpathOrResolve(filePath) {
  const resolved = path.resolve(filePath);
  try {
    return realpathSync(resolved);
  } catch {
    return resolved;
  }
}

export function isMainModule(importMetaUrl, argv1 = process.argv[1]) {
  if (argv1 === undefined) return false;
  return realpathOrResolve(fileURLToPath(importMetaUrl)) === realpathOrResolve(argv1);
}
