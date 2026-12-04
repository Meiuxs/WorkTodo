import { createInterface } from 'node:readline';

import { createCliContext } from '../cli/context.js';
import { isMainModule } from '../server/runtime/is-main-module.js';
import { readPackageVersion } from '../server/runtime/version.js';
import { createMcpServer } from './protocol.js';
import { createTools } from './tools.js';

const DATA_DIR_MISSING = '错误：--data-dir 需要一个数据目录路径';

// 直接运行 `node mcp/main.js` 时没有 CLI 的 parseArgv 兜底，必须在启动前
// 校验 --data-dir，避免缺值时静默打开真实默认数据目录。
export function parseDataDirArg(argv, warn = (line) => process.stderr.write(`${line}\n`)) {
  let dataDir;
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (token === '--data-dir') {
      const value = argv[index + 1];
      if (value === undefined || value.startsWith('-')) {
        warn(DATA_DIR_MISSING);
        return { ok: false, dataDir: undefined };
      }
      dataDir = value;
      index += 1;
      continue;
    }
    if (token.startsWith('--data-dir=')) {
      const value = token.slice('--data-dir='.length);
      if (value === '' || value.startsWith('-')) {
        warn(DATA_DIR_MISSING);
        return { ok: false, dataDir: undefined };
      }
      dataDir = value;
    }
  }
  return { ok: true, dataDir };
}

// stdout 只承载协议行；所有诊断信息必须走 stderr，否则会污染 JSON-RPC 流。
export async function startMcpServer({
  dataDir,
  version = readPackageVersion(),
  input = process.stdin,
  output = process.stdout,
  log = (line) => process.stderr.write(`${line}\n`),
} = {}) {
  const context = await createCliContext({ dataDir });
  const server = createMcpServer({ tools: createTools({ services: context }), version, output, log });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (line.trim() === '') continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '解析错误' } })}\n`);
        continue;
      }
      await server.handleMessage(message);
    }
  } finally {
    lines.close();
    context.close();
  }
}

if (isMainModule(import.meta.url)) {
  const { ok, dataDir } = parseDataDirArg(process.argv.slice(2));
  if (!ok) {
    process.exitCode = 2;
  } else {
    startMcpServer({ dataDir }).catch((error) => {
      process.stderr.write(`${error?.message ?? error}\n`);
      process.exitCode = 1;
    });
  }
}
