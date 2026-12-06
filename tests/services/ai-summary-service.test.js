import assert from 'node:assert/strict';
import test from 'node:test';

import {
  AiError,
  DEFAULT_AI_SYSTEM_PROMPT,
  buildChatRequest,
  describeAiHttpError,
  extractAiText,
  isAiConfigured,
  normalizeAiConfig,
  requestAiCompletion,
} from '../../src/services/ai-provider.js';
import {
  AiSummaryService,
  MAX_AI_TASKS,
  buildSummaryMessages,
} from '../../src/services/ai-summary-service.js';

function response(body, { status = 200 } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  };
}

test('AI 配置会收敛协议、地址、模型与默认提示词', () => {
  const empty = normalizeAiConfig();
  assert.equal(empty.enabled, false);
  assert.equal(empty.protocol, 'openai');
  assert.equal(empty.systemPrompt, DEFAULT_AI_SYSTEM_PROMPT);

  const config = normalizeAiConfig({
    enabled: true,
    protocol: 'ollama',
    baseUrl: ' http://localhost:11434/// ',
    model: ' qwen2.5 ',
    apiKey: ' secret ',
    systemPrompt: '  自定义  ',
  });
  assert.deepEqual(config, {
    enabled: true,
    protocol: 'ollama',
    baseUrl: 'http://localhost:11434',
    model: 'qwen2.5',
    apiKey: 'secret',
    systemPrompt: '自定义',
  });
  assert.equal(normalizeAiConfig({ protocol: 'unknown' }).protocol, 'openai');
  assert.equal(isAiConfigured(config), true);
  assert.equal(isAiConfigured({ ...config, enabled: false }), false);
  assert.equal(isAiConfigured({ ...config, model: '' }), false);
});

test('OpenAI 兼容请求会补齐 chat/completions 并在有 Key 时带 Bearer 头', () => {
  const { url, init } = buildChatRequest(
    { protocol: 'openai', baseUrl: 'https://api.example.com/v1/', model: 'demo', apiKey: 'k-1' },
    [{ role: 'user', content: 'hi' }],
  );
  assert.equal(url, 'https://api.example.com/v1/chat/completions');
  assert.equal(init.headers.Authorization, 'Bearer k-1');
  assert.equal(JSON.parse(init.body).model, 'demo');
  assert.equal(JSON.parse(init.body).stream, false);

  const noKey = buildChatRequest(
    { protocol: 'openai', baseUrl: 'https://api.example.com/v1/chat/completions', model: 'demo' },
    [],
  );
  assert.equal(noKey.url, 'https://api.example.com/v1/chat/completions');
  assert.equal(noKey.init.headers.Authorization, undefined);
});

test('Ollama 请求使用 /api/chat 且不自动添加鉴权头', () => {
  const { url, init } = buildChatRequest(
    { protocol: 'ollama', baseUrl: 'http://localhost:11434', model: 'llama3.1', apiKey: 'ignored' },
    [],
  );
  assert.equal(url, 'http://localhost:11434/api/chat');
  assert.equal(init.headers.Authorization, undefined);
  assert.equal(JSON.parse(init.body).options.temperature, 0.4);
});

test('AI 文本解析兼容 OpenAI、Ollama 与 Anthropic 结构', () => {
  assert.equal(extractAiText({ choices: [{ message: { content: ' A ' } }] }), 'A');
  assert.equal(extractAiText({ choices: [{ text: 'B' }] }), 'B');
  assert.equal(extractAiText({ message: { content: 'C' } }), 'C');
  assert.equal(extractAiText({ response: 'D' }), 'D');
  assert.equal(extractAiText({ content: [{ text: 'E' }] }), 'E');
  assert.equal(extractAiText({ output_text: 'F' }), 'F');
  assert.equal(extractAiText({}), '');
});

test('HTTP 错误会翻译成可操作的提示', () => {
  assert.match(describeAiHttpError(401), /API Key 无效/);
  assert.match(describeAiHttpError(404), /接口地址不存在/);
  assert.match(describeAiHttpError(429), /请求过多或额度不足/);
  assert.match(describeAiHttpError(503), /暂时不可用/);
  assert.match(describeAiHttpError(400, '{"error":{"message":"bad model"}}'), /bad model/);
});

test('总结提示词只包含统计、完成标题与分类名', () => {
  const messages = buildSummaryMessages({
    kind: 'week',
    rangeText: '9月14日 至 9月20日',
    stats: {
      completedCount: 2,
      plannedCount: 3,
      postponedCount: 1,
      plannedCompletedCount: 2,
      carriedOverCompletedCount: 0,
      createdCount: 4,
      completionRate: 2 / 3,
    },
    completedTasks: [
      { title: '完成报价', categoryId: 'c1', description: '不应出现' },
      { title: '  整理\n材料  ' },
    ],
    categories: [{ id: 'c1', name: '销售' }],
    systemPrompt: '自定义提示词',
  });

  assert.equal(messages.length, 2);
  assert.equal(messages[0].content, '自定义提示词');
  assert.match(messages[1].content, /实际完成 2 项/);
  assert.match(messages[1].content, /完成率 67%/);
  assert.match(messages[1].content, /- 完成报价（销售）/);
  assert.match(messages[1].content, /- 整理 材料/);
  assert.doesNotMatch(messages[1].content, /不应出现/);
  assert.match(messages[1].content, /9月14日 至 9月20日/);
});

test('完成清单为空或过长时提示词仍可读', () => {
  const empty = buildSummaryMessages({ completedTasks: [] });
  assert.match(empty[1].content, /- 暂无完成记录/);

  const many = buildSummaryMessages({
    completedTasks: Array.from({ length: MAX_AI_TASKS + 5 }, (_, index) => ({ title: `任务 ${index}` })),
  });
  assert.match(many[1].content, new RegExp(`共 ${MAX_AI_TASKS + 5} 条，以下为前 ${MAX_AI_TASKS} 条`));
  assert.match(many[1].content, /任务 79/);
  assert.doesNotMatch(many[1].content, /任务 80/);
});

test('未启用或未配置时生成会给出明确错误', async () => {
  const disabled = new AiSummaryService({ getConfig: async () => ({ enabled: false }) });
  await assert.rejects(() => disabled.generate(), (error) => {
    assert.ok(error instanceof AiError);
    assert.match(error.message, /还没有启用/);
    return true;
  });

  const incomplete = new AiSummaryService({ getConfig: async () => ({ enabled: true, baseUrl: '', model: '' }) });
  await assert.rejects(() => incomplete.generate(), /还没有配置完整/);
});

test('生成总结会通过传输层发送消息并返回文本与模型', async () => {
  let received = null;
  const service = new AiSummaryService({
    getConfig: async () => ({ enabled: true, protocol: 'openai', baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: 'k' }),
    transport: async ({ config, messages }) => {
      received = { config, messages };
      return { text: '  这周完成了两件事。  ', model: 'demo-2026' };
    },
  });

  const status = await service.status();
  assert.equal(status.configured, true);
  assert.equal(status.model, 'demo');

  const result = await service.generate({
    kind: 'month',
    rangeText: '9月1日 至 9月30日',
    stats: { completedCount: 1, plannedCount: 1, completionRate: 1 },
    completedTasks: [{ title: '写总结' }],
  });
  assert.equal(result.text, '这周完成了两件事。');
  assert.equal(result.model, 'demo-2026');
  assert.equal(received.config.model, 'demo');
  assert.match(received.messages[1].content, /本月工作总结/);
  assert.match(received.messages[1].content, /- 写总结/);
});

test('requestAiCompletion 成功时解析文本，失败时抛出可读错误', async () => {
  const config = { protocol: 'openai', baseUrl: 'https://api.example.com/v1', model: 'demo' };
  const messages = [{ role: 'user', content: 'hi' }];

  const success = await requestAiCompletion({
    config,
    messages,
    fetchImpl: async () => response({ model: 'demo-2', choices: [{ message: { content: '你好' } }] }),
  });
  assert.deepEqual(success, { text: '你好', model: 'demo-2' });

  await assert.rejects(
    () => requestAiCompletion({ config, messages, fetchImpl: async () => response({ error: { message: 'bad key' } }, { status: 401 }) }),
    /API Key 无效.*bad key/,
  );

  await assert.rejects(
    () => requestAiCompletion({ config, messages, fetchImpl: async () => response('<html>oops</html>') }),
    /网页而不是 AI 数据/,
  );

  await assert.rejects(
    () => requestAiCompletion({ config, messages, fetchImpl: async () => { throw new TypeError('fetch failed'); } }),
    /无法连接 AI 服务/,
  );
});

test('测试连接使用最短提示并返回服务文本', async () => {
  let messages = null;
  const service = new AiSummaryService({
    transport: async ({ messages: sent }) => {
      messages = sent;
      return { text: '连接成功', model: 'demo' };
    },
  });
  const result = await service.test({
    config: { enabled: true, protocol: 'openai', baseUrl: 'https://api.example.com/v1', model: 'demo' },
  });
  assert.equal(result.text, '连接成功');
  assert.equal(messages[1].content, '请回复：连接成功');
});
