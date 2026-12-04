import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, symlinkSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { parseArgv, UsageError } from '../../cli/args.js';
import { createCliContext, defaultDataDir } from '../../cli/context.js';
import { exitCodeFor, runCli } from '../../cli/main.js';
import { printError, printResult } from '../../cli/output.js';

function captureIo() {
  const stdout = [];
  const stderr = [];
  return {
    stdout: { write: (text) => stdout.push(text) },
    stderr: { write: (text) => stderr.push(text) },
    out: () => stdout.join(''),
    err: () => stderr.join(''),
  };
}

async function makeTmpDir(t) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

function namedError(name, message = name) {
  const error = new Error(message);
  error.name = name;
  return error;
}

test('parseArgv 解析命令、位置参数与值/布尔选项', () => {
  const parsed = parseArgv(['add', '写周报', '--date', 'today', '--json']);
  assert.equal(parsed.command, 'add');
  assert.deepEqual(parsed.positionals, ['写周报']);
  assert.equal(parsed.options.date, 'today');
  assert.equal(parsed.options.json, true);
});

test('parseArgv 支持 --date=today 内联值', () => {
  const parsed = parseArgv(['add', '写周报', '--date=today']);
  assert.equal(parsed.options.date, 'today');
});

test('parseArgv 支持布尔选项显式 true/false', () => {
  assert.equal(parseArgv(['list', '--json=true']).options.json, true);
  assert.equal(parseArgv(['list', '--json=false']).options.json, false);
});

test('parseArgv 支持 -h 与 -v 别名', () => {
  assert.equal(parseArgv(['list', '-h']).options.help, true);
  assert.equal(parseArgv(['list', '-v']).options.version, true);
});

test('parseArgv 遇到未知长选项抛用法错误', () => {
  assert.throws(
    () => parseArgv(['list', '--nope']),
    (error) => error instanceof UsageError && /未知选项/.test(error.message),
  );
});

test('parseArgv 遇到未知短选项抛用法错误', () => {
  assert.throws(
    () => parseArgv(['list', '-x']),
    (error) => error instanceof UsageError && /未知选项/.test(error.message),
  );
});

test('parseArgv 在值选项缺少值时抛用法错误', () => {
  assert.throws(
    () => parseArgv(['list', '--date']),
    (error) => error instanceof UsageError && /需要值/.test(error.message),
  );
});

test('parseArgv 在值选项后紧跟选项 token 时视为缺少值', () => {
  assert.throws(
    () => parseArgv(['list', '--data-dir', '--json']),
    (error) => error instanceof UsageError && /--data-dir 需要值/.test(error.message),
  );
  assert.throws(
    () => parseArgv(['add', '--date', '--json']),
    (error) => error instanceof UsageError && /--date 需要值/.test(error.message),
  );
});

test('parseArgv 拒绝以选项开头的命令', () => {
  assert.throws(
    () => parseArgv(['--json', 'list']),
    (error) => error instanceof UsageError && /全局选项必须写在命令之后/.test(error.message),
  );
  assert.throws(
    () => parseArgv(['-x', 'list']),
    (error) => error instanceof UsageError && /全局选项必须写在命令之后/.test(error.message),
  );
});

test('parseArgv 默认命令为 help', () => {
  const parsed = parseArgv([]);
  assert.equal(parsed.command, 'help');
  assert.deepEqual(parsed.positionals, []);
  assert.deepEqual(parsed.options, {});
});

test('全局帮助、版本与 help 命令退出 0、输出到 stdout 且不创建数据目录', async (t) => {
  const parent = await makeTmpDir(t);
  const target = path.join(parent, 'never-created');
  const packageJson = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  );
  const usageMatch = /用法：worktodo/;
  const versionMatch = new RegExp(`^${packageJson.version.replaceAll('.', '\\.')}\\s*$`);
  const cases = [
    { argv: ['--help', '--data-dir', target], match: usageMatch },
    { argv: ['-h', '--data-dir', target], match: usageMatch },
    { argv: ['help', '--data-dir', target], match: usageMatch },
    { argv: ['--version', '--data-dir', target], match: versionMatch },
    { argv: ['-v', '--data-dir', target], match: versionMatch },
  ];
  for (const { argv, match } of cases) {
    const io = captureIo();
    const code = await runCli(argv, io);
    assert.equal(code, 0, `命令 ${argv.join(' ')} 应退出 0`);
    assert.match(io.out(), match);
    assert.equal(io.err(), '');
    assert.equal(existsSync(target), false, '帮助与版本命令不得创建数据目录');
  }
});

test('未知选项退出 2、错误写 stderr 且不创建数据目录', async (t) => {
  const parent = await makeTmpDir(t);
  const target = path.join(parent, 'never-created');
  const io = captureIo();
  const code = await runCli(['list', '--data-dir', target, '--nope'], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /未知选项/);
  assert.equal(existsSync(target), false);
});

test('值选项后紧跟选项 token 时退出 2 且不创建数据目录', async (t) => {
  const parent = await makeTmpDir(t);
  const target = path.join(parent, 'never-created');
  const io = captureIo();
  const code = await runCli(['list', '--data-dir', target, '--date', '--json'], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  const payload = JSON.parse(io.err());
  assert.equal(payload.ok, false);
  assert.equal(payload.error.name, 'UsageError');
  assert.match(payload.error.message, /选项 --date 需要值/);
  assert.equal(existsSync(target), false);
});

test('命令前的全局选项退出 2、不创建数据目录且按 --json 输出', async (t) => {
  const parent = await makeTmpDir(t);
  const target = path.join(parent, 'never-created');
  const io = captureIo();
  const code = await runCli(['--json', 'list', '--data-dir', target], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  const payload = JSON.parse(io.err());
  assert.equal(payload.ok, false);
  assert.equal(payload.error.name, 'UsageError');
  assert.match(payload.error.message, /全局选项必须写在命令之后/);
  assert.equal(existsSync(target), false);
});

test('命令前的未知短选项退出 2 且不创建数据目录', async (t) => {
  const parent = await makeTmpDir(t);
  const target = path.join(parent, 'never-created');
  const io = captureIo();
  const code = await runCli(['-x', 'list', '--data-dir', target], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /未知命令或选项：-x/);
  assert.equal(existsSync(target), false);
});

// frobnicate 永远不会被注册为真实命令，避免后续任务实现 import/export 等命令后
// 这组“未知命令”fixture 再次失效。
test('未知命令退出 2，只在指定 --data-dir 中创建数据库', async (t) => {
  const parent = await makeTmpDir(t);
  const dataDir = path.join(parent, 'db');
  const io = captureIo();
  const code = await runCli(['frobnicate', '--data-dir', dataDir], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  assert.match(io.err(), /未知命令：frobnicate/);
  assert.equal(existsSync(path.join(dataDir, 'worktodo.db')), true);
  assert.equal(existsSync(path.join(dataDir, 'backups')), true);
});

test('--json 时解析错误输出 JSON 错误结构', async (t) => {
  const parent = await makeTmpDir(t);
  const target = path.join(parent, 'never-created');
  const io = captureIo();
  const code = await runCli(['list', '--json', '--data-dir', target, '--nope'], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  const payload = JSON.parse(io.err());
  assert.equal(payload.ok, false);
  assert.equal(payload.error.name, 'UsageError');
  assert.match(payload.error.message, /未知选项/);
  assert.equal(existsSync(target), false);
});

test('--json 时命令执行错误也输出 JSON 错误结构', async (t) => {
  const parent = await makeTmpDir(t);
  const dataDir = path.join(parent, 'db');
  const io = captureIo();
  const code = await runCli(['frobnicate', '--data-dir', dataDir, '--json'], io);
  assert.equal(code, 2);
  assert.equal(io.out(), '');
  const payload = JSON.parse(io.err());
  assert.equal(payload.ok, false);
  assert.equal(payload.error.name, 'UsageError');
  assert.match(payload.error.message, /未知命令：frobnicate/);
  assert.equal(existsSync(path.join(dataDir, 'worktodo.db')), true);
});

test('--json=false 时命令执行错误仍输出纯文本', async (t) => {
  const parent = await makeTmpDir(t);
  const dataDir = path.join(parent, 'db');
  const io = captureIo();
  const code = await runCli(['frobnicate', '--data-dir', dataDir, '--json=false'], io);
  assert.equal(code, 2);
  assert.match(io.err(), /未知命令：frobnicate/);
  assert.throws(() => JSON.parse(io.err()));
});

test('exitCodeFor 按错误类型映射退出码', () => {
  assert.equal(exitCodeFor(new UsageError('用法错误')), 2);
  for (const name of ['ValidationError', 'TransitionError', 'ConstraintError']) {
    assert.equal(exitCodeFor(namedError(name)), 3, name);
  }
  assert.equal(exitCodeFor(namedError('ConflictError')), 4);
  for (const name of ['BusyError', 'ServerRunningError', 'ConcurrentTransactionError']) {
    assert.equal(exitCodeFor(namedError(name)), 5, name);
  }
  assert.equal(exitCodeFor(new Error('未知错误')), 5);
  assert.equal(exitCodeFor(undefined), 5);
});

test('通过符号链接调用 CLI 时仍执行主模块并输出版本', async (t) => {
  const dir = await makeTmpDir(t);
  const target = fileURLToPath(new URL('../../cli/main.js', import.meta.url));
  const link = path.join(dir, 'worktodo-link.js');
  let entry = link;
  try {
    // 模拟 npm/npx/全局安装的 .bin/worktodo 符号链接。
    symlinkSync(target, link, 'file');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS', 'UNKNOWN'].includes(error?.code)) throw error;
    // Windows 未开启开发者模式时文件符号链接会报 EPERM；目录 junction
    // 不需要额外权限，同样能覆盖“调用路径与真实路径不同”的场景。
    try {
      const directoryLink = path.join(dir, 'worktodo-cli');
      symlinkSync(path.dirname(target), directoryLink, 'junction');
      entry = path.join(directoryLink, 'main.js');
    } catch (junctionError) {
      t.skip(`当前平台无法创建符号链接（${error.code}/${junctionError.code}），跳过链接调用测试`);
      return;
    }
  }

  const result = spawnSync(process.execPath, [entry, '--version'], {
    encoding: 'utf8',
    timeout: 60_000,
  });
  const expectedVersion = JSON.parse(
    await readFile(new URL('../../package.json', import.meta.url), 'utf8'),
  ).version;
  assert.equal(result.status, 0, result.stderr || 'CLI 应退出 0');
  assert.equal(result.stdout.trim(), expectedVersion);
  assert.equal(result.stderr, '');
});

test('createCliContext 在指定目录打开数据库并提供可用的仓储与服务', async (t) => {
  const dataDir = await makeTmpDir(t);
  const context = await createCliContext({ dataDir });
  try {
    assert.equal(context.dataDir, dataDir);
    assert.ok(context.repositories.tasks);
    assert.ok(context.repositories.tags);
    assert.ok(context.taskService);
    assert.ok(context.subtaskService);
    assert.ok(context.recurringService);
    assert.ok(context.query);
    assert.ok(context.tagService);
    assert.ok(context.backupService);
    assert.equal(typeof context.withTransaction, 'function');
    assert.deepEqual(await context.tagService.list(), []);
    await context.tagService.create('测试标签');
    assert.equal((await context.tagService.list()).length, 1);
  } finally {
    context.close();
  }
  assert.equal(existsSync(path.join(dataDir, 'worktodo.db')), true);
});

test('createCliContext 的 close() 可重复调用', async (t) => {
  const dataDir = await makeTmpDir(t);
  const context = await createCliContext({ dataDir });
  context.close();
  assert.doesNotThrow(() => context.close());
});

test('defaultDataDir 返回非空绝对路径', () => {
  const dataDir = defaultDataDir();
  assert.equal(typeof dataDir, 'string');
  assert.ok(dataDir.length > 0);
  assert.equal(path.isAbsolute(dataDir), true);
});

test('printResult 按 json 开关输出文本、压缩 JSON 或格式化 JSON', () => {
  const textIo = captureIo();
  printResult('完成', false, textIo);
  assert.equal(textIo.out(), '完成\n');
  assert.equal(textIo.err(), '');

  const compactIo = captureIo();
  printResult({ ok: true, count: 2 }, true, compactIo);
  assert.equal(compactIo.out(), '{"ok":true,"count":2}\n');

  const prettyIo = captureIo();
  printResult({ ok: true, count: 2 }, false, prettyIo);
  assert.equal(prettyIo.out(), `${JSON.stringify({ ok: true, count: 2 }, null, 2)}\n`);
});

test('printError 按 json 开关输出纯文本或 JSON 错误结构', () => {
  const textIo = captureIo();
  printError(new Error('数据库正忙'), false, textIo);
  assert.equal(textIo.out(), '');
  assert.equal(textIo.err(), '数据库正忙\n');

  const jsonIo = captureIo();
  printError(namedError('ValidationError', '标题不能为空'), true, jsonIo);
  assert.equal(jsonIo.out(), '');
  assert.deepEqual(JSON.parse(jsonIo.err()), {
    ok: false,
    error: { name: 'ValidationError', message: '标题不能为空' },
  });
});
