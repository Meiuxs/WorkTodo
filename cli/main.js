#!/usr/bin/env node
import { readFile } from 'node:fs/promises';

import { isMainModule } from '../server/runtime/is-main-module.js';
import { parseArgv, UsageError } from './args.js';
import { createCliContext } from './context.js';
import { printError, printResult } from './output.js';
import { runCommand } from './commands/index.js';

const EXIT = { usage: 2, validation: 3, conflict: 4, internal: 5 };
const VALIDATION_ERRORS = new Set(['ValidationError', 'TransitionError', 'ConstraintError']);
const INTERNAL_ERRORS = new Set(['BusyError', 'ServerRunningError', 'ConcurrentTransactionError']);
const USAGE = '用法：worktodo <add|list|show|edit|search|done|start|postpone|cancel|restore|untrash|trash|import|export|mcp|serve|doctor> [选项]\n';

export function exitCodeFor(error) {
  if (error?.name === 'UsageError') return EXIT.usage;
  if (error?.name === 'ConflictError') return EXIT.conflict;
  if (VALIDATION_ERRORS.has(error?.name)) return EXIT.validation;
  // 数据库忙、schema 过新、服务器正在运行以及同一连接上的并发事务
  // 都属于内部/环境错误（spec §10.2）。
  if (INTERNAL_ERRORS.has(error?.name)) return EXIT.internal;
  return EXIT.internal;
}

// 解析失败时 parseArgv 无法返回 options，因此直接扫描原始参数判断是否请求 JSON。
// 与 parseArgv 的布尔规则一致：--json / --json=true 为真，--json=false 为假。
function wantsJson(argv) {
  let json = false;
  for (const token of argv) {
    if (token === '--json') json = true;
    else if (token.startsWith('--json=')) json = token.slice('--json='.length) !== 'false';
  }
  return json;
}

export async function runCli(argv, io = process) {
  if (argv.includes('--version') || argv.includes('-v')) {
    const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    io.stdout.write(`${packageJson.version}\n`);
    return 0;
  }
  // 全局帮助必须先于 parseArgv：否则 `worktodo --help` 会把 `--help` 当成命令名，
  // 进而打开数据库并报“命令尚未实现”。
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout.write(USAGE);
    return 0;
  }
  let parsed;
  try {
    parsed = parseArgv(argv);
  } catch (error) {
    printError(error, wantsJson(argv), io);
    return EXIT.usage;
  }
  if (parsed.options.help || parsed.command === 'help') {
    io.stdout.write(USAGE);
    return 0;
  }
  let context;
  try {
    // serve 与 mcp 自己管理数据目录与数据库连接，不能在命令层再打开一次。
    context = ['serve', 'mcp'].includes(parsed.command) ? undefined : await createCliContext({
      dataDir: parsed.options['data-dir'],
      migrate: parsed.command !== 'doctor',
    });
    const result = await runCommand(parsed, context, io);
    // mcp 的 stdout 只允许协议行，不能把命令结果再打印一遍。
    if (parsed.command !== 'mcp') printResult(result, parsed.options.json === true, io);
    return 0;
  } catch (error) {
    printError(error, parsed.options.json === true, io);
    return exitCodeFor(error);
  } finally {
    context?.close?.();
  }
}

if (isMainModule(import.meta.url)) {
  process.exitCode = await runCli(process.argv.slice(2));
}
