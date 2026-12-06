/* AI 总结的共享协议层：只负责把设置翻译成请求、把响应翻译成文本。
   这里不读取任何存储，也不依赖 chrome/Node，扩展、Web 与服务器共用同一套规则。 */

export const AI_PROTOCOLS = Object.freeze(['openai', 'ollama']);
export const AI_TIMEOUT_MS = 45_000;

export const DEFAULT_AI_SYSTEM_PROMPT = `你是 WorkTodo 的工作总结助手。根据用户提供的一段工作数据，用简体中文写一份克制、具体、可执行的总结。

要求：
- 只引用给定数据，不编造任务、数字、原因或评价；
- 先用一句话概括这段时间的产出，再列 2 到 3 条亮点，最后给一条可执行的下一步建议；
- 亮点每条以「- 」开头，语气平等、具体，不喊口号，不使用空泛鼓励；
- 不输出标题、表格、代码块、链接或表情符号；
- 总长度 180 到 260 字。`;

/* 预设只负责把常见服务的地址和模型填好，用户仍然可以改任意字段。
   不在这里放任何密钥，也不发起网络请求。 */
export const AI_PRESETS = Object.freeze([
  Object.freeze({
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'moonshot',
    label: 'Kimi / Moonshot',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'dashscope',
    label: '通义千问',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'ollama',
    label: 'Ollama（本地）',
    protocol: 'ollama',
    baseUrl: 'http://localhost:11434',
    model: 'llama3.1',
    keyRequired: false,
  }),
  Object.freeze({
    id: 'custom',
    label: '自定义',
    protocol: 'openai',
    baseUrl: '',
    model: '',
    keyRequired: false,
  }),
]);

export class AiError extends Error {
  constructor(message, { status = null, cause = null } = {}) {
    super(message);
    this.name = 'AiError';
    this.status = status;
    if (cause !== null) this.cause = cause;
  }
}

function cleanText(value) {
  return typeof value === 'string' ? value.trim() : '';
}

function cleanBaseUrl(value) {
  return cleanText(value).replace(/\/+$/, '');
}

export function normalizeAiConfig(value = {}) {
  const source = value !== null && typeof value === 'object' ? value : {};
  const protocol = AI_PROTOCOLS.includes(source.protocol) ? source.protocol : 'openai';
  const systemPrompt = cleanText(source.systemPrompt);
  return {
    enabled: source.enabled === true,
    protocol,
    baseUrl: cleanBaseUrl(source.baseUrl),
    model: cleanText(source.model),
    apiKey: typeof source.apiKey === 'string' ? source.apiKey.trim() : '',
    systemPrompt: systemPrompt.length > 0 ? systemPrompt : DEFAULT_AI_SYSTEM_PROMPT,
  };
}

export function isAiConfigured(value) {
  const config = normalizeAiConfig(value);
  return config.enabled
    && config.baseUrl.length > 0
    && config.model.length > 0;
}

export function aiEndpointUrl(config) {
  const normalized = normalizeAiConfig(config);
  if (normalized.baseUrl.length === 0) {
    throw new AiError('请先填写 AI 接口地址。');
  }
  let url;
  try {
    url = new URL(normalized.baseUrl);
  } catch {
    throw new AiError('AI 接口地址不是有效的网址，请填写完整的 http(s) 地址。');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new AiError('AI 接口地址必须以 http:// 或 https:// 开头。');
  }
  const path = url.pathname.replace(/\/+$/, '');
  if (normalized.protocol === 'ollama') {
    url.pathname = path.endsWith('/api/chat') ? path : `${path}/api/chat`;
  } else {
    url.pathname = path.endsWith('/chat/completions') ? path : `${path}/chat/completions`;
  }
  return url.toString();
}

export function aiOrigin(config) {
  const normalized = normalizeAiConfig(config);
  const url = new URL(aiEndpointUrl(normalized));
  return `${url.protocol}//${url.host}`;
}

/* 请求体只包含对话消息和必要的采样参数。max_tokens 限制在总结所需的范围，
   避免用户误填大模型后一次生成过长、费用不可控。 */
export function buildChatRequest(config, messages) {
  const normalized = normalizeAiConfig(config);
  const url = aiEndpointUrl(normalized);
  const headers = { 'Content-Type': 'application/json' };
  // Ollama 原生接口默认不校验 Key；把 Key 留给 OpenAI 兼容协议，
  // 避免本地服务收到无意义的 Authorization 头。
  if (normalized.protocol === 'openai' && normalized.apiKey.length > 0) {
    headers.Authorization = `Bearer ${normalized.apiKey}`;
  }
  const body = normalized.protocol === 'ollama'
    ? {
      model: normalized.model,
      messages,
      stream: false,
      options: { temperature: 0.4, num_predict: 700 },
    }
    : {
      model: normalized.model,
      messages,
      temperature: 0.4,
      max_tokens: 700,
      stream: false,
    };
  return { url, init: { method: 'POST', headers, body: JSON.stringify(body) } };
}

function contentText(value) {
  if (typeof value === 'string') return value.trim();
  if (!Array.isArray(value)) return '';
  return value
    .map((part) => {
      if (typeof part === 'string') return part;
      return typeof part?.text === 'string' ? part.text : '';
    })
    .join('')
    .trim();
}

/* 兼容常见的返回结构：OpenAI choices、Ollama message/response、
   Anthropic content 数组以及部分网关的 output_text。 */
export function extractAiText(payload) {
  const candidates = [
    payload?.choices?.[0]?.message?.content,
    payload?.choices?.[0]?.text,
    payload?.message?.content,
    payload?.response,
    payload?.content?.[0]?.text,
    payload?.output_text,
  ];
  for (const candidate of candidates) {
    const text = contentText(candidate);
    if (text.length > 0) return text;
  }
  return '';
}

function responseDetail(body) {
  const text = typeof body === 'string' ? body.trim() : '';
  if (text.length === 0) return '';
  if (text.startsWith('<')) return '';
  try {
    const parsed = JSON.parse(text);
    const message = parsed?.error?.message ?? parsed?.message ?? parsed?.detail;
    if (typeof message === 'string' && message.trim().length > 0) {
      return message.trim().slice(0, 160);
    }
  } catch {
    // 非 JSON 错误体只保留截断文本，避免把整页 HTML 塞进提示。
  }
  return text.slice(0, 160);
}

export function describeAiHttpError(status, body = '') {
  const detail = responseDetail(body);
  const suffix = detail.length > 0 ? `（${detail}）` : '';
  if (status === 401 || status === 403) {
    return `API Key 无效或没有访问权限（HTTP ${status}）。${detail.length > 0 ? ` ${detail}` : ''}`;
  }
  if (status === 404) {
    return '接口地址不存在（HTTP 404），请检查 Base URL 是否包含正确的版本路径。';
  }
  if (status === 429) {
    return 'AI 服务请求过多或额度不足（HTTP 429），请稍后再试。';
  }
  if (status >= 500) {
    return `AI 服务暂时不可用（HTTP ${status}），请稍后再试。`;
  }
  return `AI 服务返回错误（HTTP ${status}）${suffix}。`;
}

function abortError() {
  const error = new Error('已取消');
  error.name = 'AbortError';
  return error;
}

/* 默认在调用时读取 globalThis.fetch，浏览器测试可以替换它而不必重建服务。 */
export async function requestAiCompletion({
  config,
  messages,
  fetchImpl = (...args) => globalThis.fetch(...args),
  signal = null,
  timeoutMs = AI_TIMEOUT_MS,
}) {
  const normalized = normalizeAiConfig(config);
  const { url, init } = buildChatRequest(normalized, messages);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    const response = await fetchImpl(url, { ...init, signal: controller.signal });
    let body;
    try {
      body = await response.text();
    } catch (error) {
      if (signal?.aborted) throw abortError();
      throw new AiError('读取 AI 服务响应失败，请稍后重试。', { cause: error });
    }
    if (response.ok !== true) {
      throw new AiError(describeAiHttpError(response.status, body), { status: response.status });
    }
    let payload;
    try {
      payload = JSON.parse(body);
    } catch (error) {
      throw new AiError(
        body.trim().startsWith('<')
          ? '接口返回了网页而不是 AI 数据，请检查 Base URL 是否指向 API 地址。'
          : 'AI 服务返回了无法解析的内容，请检查接口地址。',
        { cause: error },
      );
    }
    const text = extractAiText(payload);
    if (text.length === 0) {
      throw new AiError('AI 服务没有返回文本，请检查模型名称或接口设置。');
    }
    return {
      text,
      model: typeof payload?.model === 'string' && payload.model.trim().length > 0
        ? payload.model.trim()
        : normalized.model,
    };
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (timedOut) throw new AiError('生成超时，请检查网络或稍后重试。');
    if (error?.name === 'AbortError') throw error;
    if (error instanceof AiError) throw error;
    if (error instanceof TypeError) {
      throw new AiError('无法连接 AI 服务，请检查接口地址、网络和访问权限。', { cause: error });
    }
    throw new AiError(error?.message || 'AI 服务请求失败，请稍后重试。', { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}
