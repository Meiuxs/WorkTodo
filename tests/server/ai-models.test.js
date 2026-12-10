import assert from 'node:assert/strict';
import test from 'node:test';

import { createAiModelsHandler, createAiHandler } from '../../server/http/ai.js';

function response(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('服务器模型发现读取已保存设置并向目标服务请求模型列表', async () => {
  let requested = null;
  const handler = createAiModelsHandler({
    settingsRepository: {
      getSettings: async () => ({
        aiSummary: {
          enabled: false,
          protocol: 'openai',
          baseUrl: 'http://10.0.0.8:8000/v1',
          model: '',
          apiKey: 'lan-key',
        },
      }),
    },
    fetchImpl: async (url, init) => {
      requested = { url, init };
      return response({ data: [{ id: 'qwen2.5-7b' }, { id: 'qwen2.5-14b' }] });
    },
  });

  const result = await handler();
  assert.deepEqual(result.models, ['qwen2.5-7b', 'qwen2.5-14b']);
  assert.equal(requested.url, 'http://10.0.0.8:8000/v1/models');
  assert.equal(requested.init.headers.Authorization, 'Bearer lan-key');
});

test('服务器模型发现拒绝空地址并给出可操作提示', async () => {
  const handler = createAiModelsHandler({
    settingsRepository: { getSettings: async () => ({ aiSummary: {} }) },
    fetchImpl: async () => response({}),
  });
  await assert.rejects(() => handler(), /请先填写接口地址/);
});

test('服务器总结代理使用配置中的超时时间', async () => {
  let observed = null;
  const handler = createAiHandler({
    settingsRepository: {
      getSettings: async () => ({
        aiSummary: {
          enabled: true,
          protocol: 'openai',
          baseUrl: 'http://10.0.0.8:8000/v1',
          model: 'demo',
          timeoutMs: 90_000,
        },
      }),
    },
    fetchImpl: async (url, init) => {
      observed = init;
      return response({ choices: [{ message: { content: '完成' } }] });
    },
  });
  const result = await handler({ messages: [{ role: 'user', content: 'hi' }] });
  assert.equal(result.text, '完成');
  assert.ok(observed.signal instanceof AbortSignal);
});
