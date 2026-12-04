import assert from 'node:assert/strict';
import test from 'node:test';

import { ValidationError } from '../../src/domain/errors.js';
import { createMcpServer } from '../../mcp/protocol.js';

const INITIALIZE = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } },
};

function createHarness({ tools = [], version = '1.11.0' } = {}) {
  const lines = [];
  const logs = [];
  const server = createMcpServer({
    tools,
    version,
    output: { write: (line) => lines.push(JSON.parse(line)) },
    log: (line) => logs.push(line),
  });
  return { server, lines, logs };
}

async function initializedHarness(options) {
  const harness = createHarness(options);
  await harness.server.handleMessage(INITIALIZE);
  harness.lines.length = 0;
  return harness;
}

function workingTool(overrides = {}) {
  return {
    name: 'demo',
    description: '演示工具',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => ({ text: 'ok' }),
    ...overrides,
  };
}

test('initialize 回显支持版本并声明 tools 能力', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage(INITIALIZE);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].jsonrpc, '2.0');
  assert.equal(lines[0].id, 1);
  assert.equal(lines[0].result.protocolVersion, '2025-11-25');
  assert.deepEqual(lines[0].result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(lines[0].result.serverInfo, { name: 'worktodo', version: '1.11.0' });
});

test('不支持的协议版本回退到 2025-06-18', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({
    ...INITIALIZE,
    params: { protocolVersion: '2026-07-28', capabilities: {}, clientInfo: { name: 't', version: '1' } },
  });
  assert.equal(lines[0].result.protocolVersion, '2025-06-18');
  assert.deepEqual(lines[0].result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(lines[0].result.serverInfo, { name: 'worktodo', version: '1.11.0' });
});

test('未知方法返回 -32601', async () => {
  const { server, lines } = await initializedHarness();
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'nope' });
  assert.equal(lines[0].error.code, -32601);
  assert.match(lines[0].error.message, /未知方法/);
});

test('初始化之前的请求返回 -32002', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(lines[0].error.code, -32002);
});

test('notifications/initialized 静默丢弃，不产生响应', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({ jsonrpc: '2.0', method: 'notifications/initialized' });
  assert.equal(lines.length, 0);
});

test('未知通知不回包', async () => {
  const { server, lines } = await initializedHarness();
  await server.handleMessage({ jsonrpc: '2.0', method: 'nope' });
  assert.equal(lines.length, 0);
});

test('未初始化阶段的通知不回包', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({ jsonrpc: '2.0', method: 'tools/list' });
  assert.equal(lines.length, 0);
});

test('ping 通知不回包', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({ jsonrpc: '2.0', method: 'ping' });
  assert.equal(lines.length, 0);
});

test('带 id 的 notifications/initialized 是请求，会收到响应而不是永久等待', async () => {
  const { server, lines } = await initializedHarness();
  await server.handleMessage({ jsonrpc: '2.0', id: 9, method: 'notifications/initialized' });
  assert.equal(lines.length, 1);
  assert.equal(lines[0].id, 9);
  assert.equal(lines[0].error.code, -32601);
});

test('请求 id 为 0、字符串与显式 null 时原样回显', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({ jsonrpc: '2.0', id: 0, method: 'ping' });
  await server.handleMessage({ jsonrpc: '2.0', id: 'abc', method: 'ping' });
  await server.handleMessage({ jsonrpc: '2.0', id: null, method: 'ping' });
  assert.equal(lines.length, 3);
  assert.equal(lines[0].id, 0);
  assert.equal(lines[1].id, 'abc');
  assert.equal(Object.prototype.hasOwnProperty.call(lines[2], 'id'), true);
  assert.equal(lines[2].id, null);
});

test('tools/call 参数形状错误返回 -32602', async () => {
  const { server, lines } = await initializedHarness({ tools: [workingTool()] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 42 } });
  assert.equal(lines[0].error.code, -32602);
  assert.match(lines[0].error.message, /params\.name/);

  await server.handleMessage({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'x', arguments: [] } });
  assert.equal(lines[1].error.code, -32602);
  assert.match(lines[1].error.message, /params\.arguments/);
});

test('tools/call 未知工具返回 -32602', async () => {
  const { server, lines } = await initializedHarness({ tools: [workingTool()] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'missing' } });
  assert.equal(lines[0].error.code, -32602);
  assert.match(lines[0].error.message, /未知工具/);
});

test('工具执行失败使用 isError 而不是 JSON-RPC error', async () => {
  const tool = workingTool({
    handler: async () => {
      throw new ValidationError('标题不能为空');
    },
  });
  const { server, lines, logs } = await initializedHarness({ tools: [tool] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'demo', arguments: {} } });
  assert.equal(lines[0].error, undefined);
  assert.equal(lines[0].result.isError, true);
  assert.deepEqual(lines[0].result.content, [{ type: 'text', text: '标题不能为空' }]);
  assert.equal(logs.length, 1);
});

test('工具返回 isError 时原样透传', async () => {
  const tool = workingTool({
    handler: async () => ({
      text: '冲突',
      structuredContent: { revision: 3, conflict: true },
      isError: true,
    }),
  });
  const { server, lines } = await initializedHarness({ tools: [tool] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'demo', arguments: {} } });
  assert.equal(lines[0].error, undefined);
  assert.deepEqual(lines[0].result.content, [{ type: 'text', text: '冲突' }]);
  assert.deepEqual(lines[0].result.structuredContent, { revision: 3, conflict: true });
  assert.equal(lines[0].result.isError, true);
});

test('工具返回结构化内容时透传 structuredContent', async () => {
  const tool = workingTool({ handler: async () => ({ text: 'ok', structuredContent: { count: 1 } }) });
  const { server, lines } = await initializedHarness({ tools: [tool] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'demo', arguments: {} } });
  assert.deepEqual(lines[0].result, {
    content: [{ type: 'text', text: 'ok' }],
    structuredContent: { count: 1 },
  });
});

test('工具返回 isError: false 时保留字面值', async () => {
  const tool = workingTool({ handler: async () => ({ text: 'ok', isError: false }) });
  const { server, lines } = await initializedHarness({ tools: [tool] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'demo', arguments: {} } });
  assert.deepEqual(lines[0].result, { content: [{ type: 'text', text: 'ok' }], isError: false });
});

test('tools/list 返回工具元数据但不暴露 handler', async () => {
  const tool = workingTool();
  const { server, lines } = await initializedHarness({ tools: [tool] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(lines[0].result, {
    tools: [{ name: 'demo', description: '演示工具', inputSchema: { type: 'object', properties: {} } }],
  });
});

test('协议层内部异常返回 -32603', async () => {
  const broken = { name: undefined, description: '损坏', inputSchema: { type: 'object' }, handler: async () => ({ text: 'x' }) };
  const { server, lines, logs } = await initializedHarness({ tools: [broken] });
  await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(lines[0].error.code, -32603);
  assert.equal(lines[0].error.message, '内部错误');
  assert.equal(logs.length, 1);
});

test('tools/list 拒绝缺少 description、inputSchema 或 handler 的损坏工具', async () => {
  for (const broken of [
    { name: 'x', inputSchema: { type: 'object' }, handler: async () => ({ text: 'x' }) },
    { name: 'x', description: '描述', handler: async () => ({ text: 'x' }) },
    { name: 'x', description: '描述', inputSchema: { type: 'object' } },
    { name: '', description: '描述', inputSchema: { type: 'object' }, handler: async () => ({ text: 'x' }) },
    { name: 'x', description: '描述', inputSchema: [], handler: async () => ({ text: 'x' }) },
    null,
  ]) {
    const { server, lines } = await initializedHarness({ tools: [broken] });
    await server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
    assert.equal(lines[0].error.code, -32603);
  }
});

test('构造期接受 null 工具项，由 tools/list 转成 -32603', async () => {
  let harness;
  assert.doesNotThrow(() => {
    harness = createHarness({ tools: [null] });
  });
  await harness.server.handleMessage(INITIALIZE);
  harness.lines.length = 0;
  await harness.server.handleMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.equal(harness.lines[0].error.code, -32603);
});

test('无效的 JSON-RPC 请求返回 -32600', async () => {
  const { server, lines } = createHarness();
  await server.handleMessage({ id: 2, method: 'initialize' });
  assert.equal(lines[0].error.code, -32600);
});
