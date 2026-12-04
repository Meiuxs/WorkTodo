import { createInterface } from 'node:readline';

import { createCliContext } from '../cli/context.js';
import { isMainModule } from '../server/runtime/is-main-module.js';
import { readPackageVersion } from '../server/runtime/version.js';
import { createMcpServer } from './protocol.js';
import { createTools } from './tools.js';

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
  const index = process.argv.indexOf('--data-dir');
  const dataDir = index === -1 ? undefined : process.argv[index + 1];
  startMcpServer({ dataDir }).catch((error) => {
    process.stderr.write(`${error?.message ?? error}\n`);
    process.exitCode = 1;
  });
}
