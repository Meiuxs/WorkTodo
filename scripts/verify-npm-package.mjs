import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { runNpm } from './npm-run.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const version = manifest.version;
const tarball = path.resolve(process.argv[2] ?? path.join(repoRoot, 'dist', `worktodo-v${version}.tgz`));
const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), 'worktodo-npm-verify-'));
const installDir = path.join(temporaryRoot, 'install');
const userConfig = path.join(temporaryRoot, 'npmrc');
const dataDir = path.join(temporaryRoot, 'data');

function runNode(entry, args) {
  return execFileSync(process.execPath, [entry, ...args], { encoding: 'utf8' });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await delay(25);
  }
  throw new Error(`等待超时：${label}`);
}

async function verifyMcp(cliMain) {
  const child = spawn(process.execPath, [cliMain, 'mcp', '--data-dir', dataDir], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  let buffer = '';
  let stderr = '';
  const messages = [];
  const protocolErrors = [];
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let index;
    while ((index = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, index).trim();
      buffer = buffer.slice(index + 1);
      if (line === '') continue;
      try {
        messages.push(JSON.parse(line));
      } catch {
        protocolErrors.push(line);
      }
    }
  });
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  send({
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'worktodo-offline-verify', version: '1.0.0' },
    },
  });
  send({ jsonrpc: '2.0', method: 'notifications/initialized' });
  send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  send({
    jsonrpc: '2.0',
    id: 3,
    method: 'tools/call',
    params: { name: 'create_task', arguments: { title: 'MCP 离线包验证', date: 'today' } },
  });
  send({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'list_today', arguments: {} } });

  try {
    await waitFor(() => messages.some((message) => message.id === 4), 15_000, 'MCP tools/call 响应');
  } finally {
    child.stdin.end();
  }
  const exitCode = await new Promise((resolve) => {
    if (child.exitCode !== null) resolve(child.exitCode);
    else child.once('exit', (code) => resolve(code));
  });

  if (protocolErrors.length > 0) throw new Error(`MCP stdout 出现非协议内容：${protocolErrors[0]}`);
  if (exitCode !== 0) throw new Error(`MCP 进程退出码 ${exitCode}：${stderr}`);
  const initialize = messages.find((message) => message.id === 1);
  const toolsList = messages.find((message) => message.id === 2);
  const created = messages.find((message) => message.id === 3);
  const listed = messages.find((message) => message.id === 4);
  if (initialize?.result?.serverInfo?.name !== 'worktodo') throw new Error('MCP initialize 返回异常');
  if (initialize.result.serverInfo.version !== version) throw new Error('MCP 版本与 manifest 不一致');
  if (toolsList?.result?.tools?.length !== 21) throw new Error('MCP 工具数量不是 21');
  if (created?.result?.isError === true) throw new Error(`MCP 创建任务失败：${created.result.content?.[0]?.text}`);
  if (!JSON.stringify(listed?.result ?? {}).includes('MCP 离线包验证')) throw new Error('MCP 列表没有返回刚创建的任务');
  return { toolCount: toolsList.result.tools.length };
}

try {
  await stat(tarball);
  await mkdir(installDir, { recursive: true });
  await writeFile(path.join(installDir, 'package.json'), '{}\n', 'utf8');
  await writeFile(userConfig, '', 'utf8');
  runNpm(['install', '--offline', '--no-audit', '--no-fund', tarball], {
    cwd: installDir,
    env: { NPM_CONFIG_USERCONFIG: userConfig },
  });

  const packageRoot = path.join(installDir, 'node_modules', 'worktodo');
  const packageJson = JSON.parse(await readFile(path.join(packageRoot, 'package.json'), 'utf8'));
  if (packageJson.name !== 'worktodo') throw new Error(`包名异常：${packageJson.name}`);
  if (packageJson.version !== version) throw new Error(`包版本异常：${packageJson.version}`);
  if (packageJson.bin?.worktodo !== 'cli/main.js') throw new Error('缺少 worktodo 可执行入口');
  if (packageJson.engines?.node !== '>=24') throw new Error('缺少 Node 24 版本要求');
  if (packageJson.dependencies !== undefined && Object.keys(packageJson.dependencies).length > 0) {
    throw new Error('离线包不应包含运行时依赖');
  }
  await stat(path.join(packageRoot, 'docs', 'cli-mcp-tutorial.md'));

  const cliMain = path.join(packageRoot, 'cli', 'main.js');
  const cliVersion = runNode(cliMain, ['--version']).trim();
  if (cliVersion !== version) throw new Error(`CLI 版本异常：${cliVersion}`);
  const help = runNode(cliMain, ['--help']);
  if (!help.includes('add') || !help.includes('mcp')) throw new Error('CLI 帮助缺少命令');

  const added = JSON.parse(runNode(cliMain, ['add', '离线包验证任务', '--date', 'today', '--json', '--data-dir', dataDir]));
  const listed = JSON.parse(runNode(cliMain, ['list', 'today', '--json', '--data-dir', dataDir]));
  if (!listed.some((task) => task.title === '离线包验证任务')) throw new Error('CLI 列表没有返回刚创建的任务');
  const completed = JSON.parse(runNode(cliMain, ['done', added.task.id.slice(0, 8), '--json', '--data-dir', dataDir]));
  if (completed.task.lifecycle !== 'completed') throw new Error('CLI 完成任务失败');
  const doctor = JSON.parse(runNode(cliMain, ['doctor', '--json', '--data-dir', dataDir]));
  if (doctor.integrity !== 'ok') throw new Error(`数据库完整性检查失败：${doctor.integrity}`);

  const mcp = await verifyMcp(cliMain);
  console.log(`npm package verified: ${path.basename(tarball)}`);
  console.log(`- CLI: add/list/done/doctor 通过，版本 ${version}`);
  console.log(`- MCP: initialize、tools/list（${mcp.toolCount} 个工具）与工具调用通过`);
  console.log('- 安装方式：离线 tarball，无运行时依赖');
} finally {
  await rm(temporaryRoot, { recursive: true, force: true }).catch(() => {});
}
