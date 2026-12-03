import { UsageError } from '../args.js';

// Task 18 会把这里替换为真实命令分发；当前仅用于验证 CLI 基础流程。
export async function runCommand(parsed) {
  throw new UsageError(`命令尚未实现：${parsed.command}`);
}
