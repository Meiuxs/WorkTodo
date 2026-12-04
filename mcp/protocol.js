const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18'];
const FALLBACK_PROTOCOL_VERSION = '2025-06-18';

// MCP 工具定义在对外暴露前必须完整：tools/list 是客户端发现能力的唯一入口，
// 损坏的工具项静默跳过会让客户端在调用时才失败，因此这里直接抛错，
// 由 handleMessage 的 catch 统一转成 -32603。
function assertToolDefinition(tool) {
  if (tool === null || typeof tool !== 'object') throw new TypeError('工具定义必须是对象');
  if (typeof tool.name !== 'string' || tool.name === '') throw new TypeError('工具 name 必须是非空字符串');
  if (typeof tool.description !== 'string') throw new TypeError('工具 description 必须是字符串');
  if (tool.inputSchema === null || typeof tool.inputSchema !== 'object' || Array.isArray(tool.inputSchema)) {
    throw new TypeError('工具 inputSchema 必须是非 null 对象');
  }
  if (typeof tool.handler !== 'function') throw new TypeError('工具 handler 必须是函数');
}

export function createMcpServer({ tools, version, output, log = () => {} }) {
  // 构造期不能因为损坏的工具项崩溃（否则 tools/list 的 -32603 转换不会发生）。
  // 只把名字有效的工具放进查找表；非法项留在 tools 中，由 tools/list 校验抛出。
  const byName = new Map();
  for (const tool of tools) {
    if (tool !== null && typeof tool === 'object' && typeof tool.name === 'string' && tool.name !== '') {
      byName.set(tool.name, tool);
    }
  }
  let initialized = false;

  function send(message) {
    output.write(`${JSON.stringify(message)}\n`);
  }

  function ok(id, result) {
    send({ jsonrpc: '2.0', id, result });
  }

  function fail(id, code, message) {
    send({ jsonrpc: '2.0', id, error: { code, message } });
  }

  return {
    async handleMessage(message) {
      if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        fail(message?.id ?? null, -32600, '无效请求');
        return;
      }
      const { id, method, params } = message;
      // JSON-RPC 2.0 §4.2：通知是没有 id 字段的请求，服务端 MUST NOT 回包。
      // 是否缺省用 hasOwnProperty 判断，避免把 id: 0 或显式 null 当作通知。
      const isNotification = !Object.prototype.hasOwnProperty.call(message, 'id');
      try {
        // notifications/initialized、未知通知、未初始化阶段的通知和 ping 通知
        // 都在这里静默丢弃；请求才进入下面的分发并回包。
        if (isNotification) return;
        if (method === 'initialize') {
          initialized = true;
          const requested = params?.protocolVersion;
          ok(id, {
            protocolVersion: SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : FALLBACK_PROTOCOL_VERSION,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'worktodo', version },
          });
          return;
        }
        if (method === 'ping') {
          ok(id, {});
          return;
        }
        if (!initialized) {
          fail(id, -32002, '尚未初始化');
          return;
        }
        if (method === 'tools/list') {
          for (const tool of tools) assertToolDefinition(tool);
          ok(id, {
            tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })),
          });
          return;
        }
        if (method === 'tools/call') {
          if (typeof params?.name !== 'string') {
            fail(id, -32602, 'params.name 必须是字符串');
            return;
          }
          if (
            params.arguments !== undefined
            && (params.arguments === null || typeof params.arguments !== 'object' || Array.isArray(params.arguments))
          ) {
            fail(id, -32602, 'params.arguments 必须是对象');
            return;
          }
          const tool = byName.get(params.name);
          if (tool === undefined) {
            fail(id, -32602, `未知工具：${params.name}`);
            return;
          }
          try {
            const result = await tool.handler(params.arguments ?? {});
            ok(id, {
              content: [{ type: 'text', text: result.text }],
              ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
              ...(result.isError === undefined ? {} : { isError: result.isError }),
            });
          } catch (error) {
            log(`工具 ${params.name} 执行失败：${error?.message ?? error}`);
            ok(id, { content: [{ type: 'text', text: error?.message ?? '工具执行失败' }], isError: true });
          }
          return;
        }
        fail(id, -32601, `未知方法：${method}`);
      } catch (error) {
        log(`协议处理失败：${error?.message ?? error}`);
        fail(id ?? null, -32603, '内部错误');
      }
    },
  };
}
