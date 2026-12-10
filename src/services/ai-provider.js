/* AI 总结的共享协议层：只负责把设置翻译成请求、把响应翻译成文本。
   这里不读取任何存储，也不依赖 chrome/Node，扩展、Web 与服务器共用同一套规则。

   协议与鉴权刻意分开：协议决定路径和请求体，鉴权决定密钥放在请求头还是查询参数。
   内网网关经常要求 api-key、x-api-key 或自定义头，拆开后不必为每个网关新增协议。 */

export const AI_PROTOCOLS = Object.freeze(['openai', 'anthropic', 'gemini', 'ollama']);
export const AI_AUTH_MODES = Object.freeze(['bearer', 'header', 'query', 'none']);
export const AI_TIMEOUT_MS = 45_000;
export const AI_TIMEOUT_MIN_MS = 5_000;
export const AI_TIMEOUT_MAX_MS = 300_000;
export const AI_TEMPERATURE_DEFAULT = 0.4;
export const AI_MAX_TOKENS_DEFAULT = 700;
export const AI_MAX_TOKENS_LIMIT = 8_000;

export const AI_PROTOCOL_LABELS = Object.freeze({
  openai: 'OpenAI 兼容',
  anthropic: 'Anthropic Messages',
  gemini: 'Google Gemini',
  ollama: 'Ollama',
});

export const AI_AUTH_LABELS = Object.freeze({
  bearer: 'Bearer 令牌',
  header: '自定义请求头',
  query: '查询参数',
  none: '不鉴权',
});

export const DEFAULT_AI_SYSTEM_PROMPT = `你是 WorkTodo 的工作总结助手。根据用户提供的一段工作数据，用简体中文写一份克制、具体、可执行的总结。

要求：
- 只引用给定数据，不编造任务、数字、原因或评价；
- 先用一句话概括这段时间的产出，再列 2 到 3 条亮点，最后给一条可执行的下一步建议；
- 亮点每条以「- 」开头，语气平等、具体，不喊口号，不使用空泛鼓励；
- 不输出标题、表格、代码块、链接或表情符号；
- 总长度 180 到 260 字。`;

const PROTOCOL_AUTH_DEFAULTS = Object.freeze({
  openai: Object.freeze({ authMode: 'bearer', authHeader: 'Authorization', authPrefix: 'Bearer ' }),
  anthropic: Object.freeze({ authMode: 'header', authHeader: 'x-api-key', authPrefix: '' }),
  gemini: Object.freeze({ authMode: 'query', authHeader: 'key', authPrefix: '' }),
  ollama: Object.freeze({ authMode: 'none', authHeader: '', authPrefix: '' }),
});

const HEADER_NAME = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/;
const MAX_EXTRA_HEADERS = 32;
const MAX_EXTRA_BODY_LENGTH = 8_000;

/* 预设只负责把常见服务的地址、模型与鉴权方式填好，用户仍然可以改任意字段。
   不在这里放任何密钥，也不发起网络请求。 */
export const AI_PRESETS = Object.freeze([
  Object.freeze({
    id: 'openai',
    group: '云服务',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'deepseek',
    group: '云服务',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'moonshot',
    group: '云服务',
    label: 'Kimi / Moonshot',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    model: 'moonshot-v1-8k',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'dashscope',
    group: '云服务',
    label: '通义千问',
    protocol: 'openai',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'zhipu',
    group: '云服务',
    label: '智谱 GLM',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    model: 'glm-4-flash',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'siliconflow',
    group: '云服务',
    label: '硅基流动 SiliconFlow',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    model: 'Qwen/Qwen2.5-7B-Instruct',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'anthropic',
    group: '云服务',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-5-5',
    authMode: 'header',
    authHeader: 'x-api-key',
    authPrefix: '',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'gemini',
    group: '云服务',
    label: 'Google Gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
    authMode: 'query',
    authHeader: 'key',
    authPrefix: '',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'vllm',
    group: '本地与内网',
    label: 'vLLM / SGLang（OpenAI 兼容）',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:8000/v1',
    model: '',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: false,
  }),
  Object.freeze({
    id: 'lmstudio',
    group: '本地与内网',
    label: 'LM Studio',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: '',
    authMode: 'none',
    authHeader: '',
    authPrefix: '',
    keyRequired: false,
  }),
  Object.freeze({
    id: 'oneapi',
    group: '本地与内网',
    label: 'One API / New API',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:3000/v1',
    model: '',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
    keyRequired: true,
  }),
  Object.freeze({
    id: 'xinference',
    group: '本地与内网',
    label: 'Xinference',
    protocol: 'openai',
    baseUrl: 'http://127.0.0.1:9997/v1',
    model: '',
    authMode: 'none',
    authHeader: '',
    authPrefix: '',
    keyRequired: false,
  }),
  Object.freeze({
    id: 'ollama',
    group: '本地与内网',
    label: 'Ollama（本地）',
    protocol: 'ollama',
    baseUrl: 'http://localhost:11434',
    model: 'llama3.1',
    authMode: 'none',
    authHeader: '',
    authPrefix: '',
    keyRequired: false,
  }),
  Object.freeze({
    id: 'custom',
    group: '其他',
    label: '自定义',
    protocol: 'openai',
    baseUrl: '',
    model: '',
    authMode: 'bearer',
    authHeader: 'Authorization',
    authPrefix: 'Bearer ',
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

function protocolAuthDefaults(protocol) {
  return PROTOCOL_AUTH_DEFAULTS[protocol] ?? PROTOCOL_AUTH_DEFAULTS.openai;
}

function normalizeHeaders(value) {
  const headers = {};
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return headers;
  for (const [name, raw] of Object.entries(value).slice(0, MAX_EXTRA_HEADERS)) {
    if (!HEADER_NAME.test(name) || typeof raw !== 'string') continue;
    const headerValue = raw.trim();
    if (headerValue.length === 0 || headerValue.length > 2_000) continue;
    headers[name] = headerValue;
  }
  return headers;
}

function normalizeExtraBody(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  let serialized;
  try {
    serialized = JSON.stringify(value);
  } catch {
    return {};
  }
  if (typeof serialized !== 'string' || serialized.length > MAX_EXTRA_BODY_LENGTH) return {};
  try {
    return JSON.parse(serialized);
  } catch {
    return {};
  }
}

function numberInRange(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}

export function normalizeAiConfig(value = {}) {
  const source = value !== null && typeof value === 'object' ? value : {};
  const protocol = AI_PROTOCOLS.includes(source.protocol) ? source.protocol : 'openai';
  const defaults = protocolAuthDefaults(protocol);
  const systemPrompt = cleanText(source.systemPrompt);
  const authMode = AI_AUTH_MODES.includes(source.authMode) ? source.authMode : defaults.authMode;
  const rawHeader = cleanText(source.authHeader);
  const authHeader = authMode === 'none'
    ? ''
    : (rawHeader.length > 0 && HEADER_NAME.test(rawHeader) ? rawHeader : defaults.authHeader);
  return {
    enabled: source.enabled === true,
    protocol,
    baseUrl: cleanBaseUrl(source.baseUrl),
    model: cleanText(source.model),
    apiKey: typeof source.apiKey === 'string' ? source.apiKey.trim() : '',
    authMode,
    authHeader,
    // 前缀不能 trim：Bearer 后面的空格属于值的一部分。不鉴权时不留残余前缀。
    authPrefix: authMode === 'none'
      ? ''
      : (typeof source.authPrefix === 'string' ? source.authPrefix : defaults.authPrefix),
    extraHeaders: normalizeHeaders(source.extraHeaders),
    extraBody: normalizeExtraBody(source.extraBody),
    timeoutMs: Math.round(numberInRange(source.timeoutMs, AI_TIMEOUT_MS, AI_TIMEOUT_MIN_MS, AI_TIMEOUT_MAX_MS)),
    temperature: numberInRange(source.temperature, AI_TEMPERATURE_DEFAULT, 0, 2),
    maxTokens: Math.round(numberInRange(source.maxTokens, AI_MAX_TOKENS_DEFAULT, 1, AI_MAX_TOKENS_LIMIT)),
    systemPrompt: systemPrompt.length > 0 ? systemPrompt : DEFAULT_AI_SYSTEM_PROMPT,
  };
}

export function isAiConfigured(value) {
  const config = normalizeAiConfig(value);
  return config.enabled
    && config.baseUrl.length > 0
    && config.model.length > 0;
}

function ensureSuffix(pathname, suffix) {
  const path = pathname.replace(/\/+$/, '');
  return path.endsWith(suffix) ? path : `${path}${suffix}`;
}

/* Gemini 的模型名在路径里：/v1beta/models/<model>:generateContent。
   用户如果已经粘贴了完整端点，就不再改写；只粘贴到 /models 时补模型名。 */
function geminiPath(pathname, model) {
  const path = pathname.replace(/\/+$/, '');
  if (path.endsWith(':generateContent')) return path;
  if (/\/models\/[^/]+$/.test(path)) return `${path}:generateContent`;
  if (model.length === 0) throw new AiError('请先填写 Gemini 模型名称。');
  return `${path}/models/${encodeURIComponent(model)}:generateContent`;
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
  } else if (normalized.protocol === 'anthropic') {
    url.pathname = ensureSuffix(path, '/messages');
  } else if (normalized.protocol === 'gemini') {
    url.pathname = geminiPath(path, normalized.model);
  } else {
    url.pathname = ensureSuffix(path, '/chat/completions');
  }
  return url.toString();
}

export function aiOrigin(config) {
  const normalized = normalizeAiConfig(config);
  const url = new URL(aiEndpointUrl(normalized));
  return `${url.protocol}//${url.host}`;
}

/* 鉴权在额外请求头之后应用：显式填写的鉴权字段优先，避免被自定义头覆盖。
   query 模式只把密钥放进查询参数，适合 Gemini 这类不接受鉴权头的服务。 */
function applyAuth(url, headers, config) {
  if (config.authMode === 'none' || config.apiKey.length === 0) return;
  if (config.authMode === 'query') {
    url.searchParams.set(config.authHeader.length > 0 ? config.authHeader : 'key', config.apiKey);
    return;
  }
  const name = config.authHeader.length > 0
    ? config.authHeader
    : (config.authMode === 'bearer' ? 'Authorization' : 'x-api-key');
  headers[name] = `${config.authPrefix}${config.apiKey}`;
}

function splitSystemMessages(messages) {
  const system = [];
  const rest = [];
  for (const message of Array.isArray(messages) ? messages : []) {
    if (message?.role === 'system') {
      const text = typeof message.content === 'string' ? message.content.trim() : '';
      if (text.length > 0) system.push(text);
    } else {
      rest.push(message);
    }
  }
  return { system: system.join('\n\n'), rest };
}

function messageText(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content.map((part) => (typeof part === 'string' ? part : part?.text ?? '')).join('');
  }
  return '';
}

function chatBody(config, messages) {
  const { system, rest } = splitSystemMessages(messages);
  if (config.protocol === 'ollama') {
    return {
      model: config.model,
      messages,
      stream: false,
      options: { temperature: config.temperature, num_predict: config.maxTokens },
    };
  }
  if (config.protocol === 'anthropic') {
    return {
      model: config.model,
      ...(system.length > 0 ? { system } : {}),
      messages: rest.map((message) => ({
        role: message?.role === 'assistant' ? 'assistant' : 'user',
        content: messageText(message),
      })),
      max_tokens: config.maxTokens,
      temperature: config.temperature,
      stream: false,
    };
  }
  if (config.protocol === 'gemini') {
    return {
      ...(system.length > 0 ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: rest.map((message) => ({
        role: message?.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: messageText(message) }],
      })),
      generationConfig: {
        temperature: config.temperature,
        maxOutputTokens: config.maxTokens,
      },
    };
  }
  return {
    model: config.model,
    messages,
    temperature: config.temperature,
    max_tokens: config.maxTokens,
    stream: false,
  };
}

/* 请求体只包含对话消息和必要的采样参数。max_tokens 限制在总结所需的范围，
   避免用户误填大模型后一次生成过长、费用不可控。额外参数最后合并，
   但 stream 始终收紧为 false：总结页只处理一次性响应。 */
export function buildChatRequest(config, messages) {
  const normalized = normalizeAiConfig(config);
  const url = new URL(aiEndpointUrl(normalized));
  const headers = { 'Content-Type': 'application/json', ...normalized.extraHeaders };
  if (normalized.protocol === 'anthropic') {
    if (headers['anthropic-version'] === undefined) headers['anthropic-version'] = '2023-06-01';
    if (headers['anthropic-dangerous-direct-browser-access'] === undefined) {
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    }
  }
  applyAuth(url, headers, normalized);
  const body = { ...chatBody(normalized, messages), ...normalized.extraBody };
  body.stream = false;
  return { url: url.toString(), init: { method: 'POST', headers, body: JSON.stringify(body) } };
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

function responsesText(payload) {
  if (!Array.isArray(payload?.output)) return '';
  return payload.output
    .map((item) => contentText(item?.content) || contentText(item?.text))
    .join('')
    .trim();
}

/* 兼容常见的返回结构：OpenAI choices、Ollama message/response、
   Anthropic content 数组、Gemini candidates、OpenAI Responses 的 output 数组
   以及部分网关的 output_text。 */
export function extractAiText(payload) {
  const candidates = [
    payload?.choices?.[0]?.message?.content,
    payload?.choices?.[0]?.text,
    payload?.message?.content,
    payload?.response,
    payload?.content?.[0]?.text,
    payload?.candidates?.[0]?.content?.parts,
    responsesText(payload),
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
    return '接口地址不存在（HTTP 404），请检查 Base URL、协议和接口路径。';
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

function timeoutError(message) {
  return new AiError(message);
}

/* 默认在调用时读取 globalThis.fetch，浏览器测试可以替换它而不必重建服务。 */
export async function requestAiCompletion({
  config,
  messages,
  fetchImpl = (...args) => globalThis.fetch(...args),
  signal = null,
  timeoutMs = null,
}) {
  const normalized = normalizeAiConfig(config);
  const { url, init } = buildChatRequest(normalized, messages);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs ?? normalized.timeoutMs);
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
    const reportedModel = typeof payload?.model === 'string' && payload.model.trim().length > 0
      ? payload.model.trim()
      : typeof payload?.modelVersion === 'string' && payload.modelVersion.trim().length > 0
        ? payload.modelVersion.trim()
        : normalized.model;
    return { text, model: reportedModel };
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (timedOut) throw new AiError('生成超时，请检查网络、模型速度或调高超时时间。');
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

/* 模型发现与总结共用鉴权规则，但不依赖模型名：
   Gemini 的模型列表在 /models，Ollama 在 /api/tags，其余按 /models 处理。 */
export function aiModelsUrl(config) {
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
    const base = path.replace(/\/api\/chat$/, '');
    url.pathname = `${base}/api/tags`;
    return url.toString();
  }
  let base = path
    .replace(/\/chat\/completions$/, '')
    .replace(/\/messages$/, '')
    .replace(/:generateContent$/, '')
    .replace(/\/models\/[^/]+$/, '');
  if (!base.endsWith('/models')) base = `${base}/models`;
  url.pathname = base || '/models';
  return url.toString();
}

function modelNames(protocol, payload) {
  const candidates = protocol === 'ollama'
    ? (Array.isArray(payload?.models) ? payload.models.map((item) => item?.name ?? item?.model) : [])
    : [
      ...(Array.isArray(payload?.data) ? payload.data.map((item) => item?.id) : []),
      ...(Array.isArray(payload?.models) ? payload.models.map((item) => item?.name ?? item?.id) : []),
    ];
  const names = candidates
    .filter((name) => typeof name === 'string')
    .map((name) => name.trim().replace(/^models\//, ''))
    .filter((name) => name.length > 0);
  return [...new Set(names)];
}

export async function listAiModels({
  config,
  fetchImpl = (...args) => globalThis.fetch(...args),
  signal = null,
  timeoutMs = 15_000,
} = {}) {
  const normalized = normalizeAiConfig(config);
  const url = new URL(aiModelsUrl(normalized));
  const headers = { Accept: 'application/json', ...normalized.extraHeaders };
  if (normalized.protocol === 'anthropic') {
    if (headers['anthropic-version'] === undefined) headers['anthropic-version'] = '2023-06-01';
    if (headers['anthropic-dangerous-direct-browser-access'] === undefined) {
      headers['anthropic-dangerous-direct-browser-access'] = 'true';
    }
  }
  applyAuth(url, headers, normalized);

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });

  try {
    const response = await fetchImpl(url.toString(), { method: 'GET', headers, signal: controller.signal });
    const body = await response.text();
    if (response.ok !== true) {
      throw new AiError(describeAiHttpError(response.status, body), { status: response.status });
    }
    let payload;
    try {
      payload = JSON.parse(body);
    } catch (error) {
      throw new AiError('模型列表不是可解析的 JSON，请检查接口地址。', { cause: error });
    }
    const models = modelNames(normalized.protocol, payload);
    if (models.length === 0) {
      throw new AiError('服务没有返回模型列表，请手动填写模型名称。');
    }
    return models;
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (timedOut) throw new AiError('获取模型列表超时，请检查网络或接口地址。');
    if (error?.name === 'AbortError') throw error;
    if (error instanceof AiError) throw error;
    if (error instanceof TypeError) {
      throw new AiError('无法连接 AI 服务，请检查接口地址、网络和访问权限。', { cause: error });
    }
    throw new AiError(error?.message || '获取模型列表失败，请稍后重试。', { cause: error });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', forwardAbort);
  }
}
