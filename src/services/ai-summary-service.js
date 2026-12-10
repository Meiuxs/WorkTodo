import {
  AI_PROTOCOL_LABELS,
  AiError,
  DEFAULT_AI_SYSTEM_PROMPT,
  isAiConfigured,
  listAiModels,
  normalizeAiConfig,
  requestAiCompletion,
} from './ai-provider.js';

export const MAX_AI_TASKS = 80;

function plainTitle(title) {
  const text = String(title ?? '').replace(/\s+/g, ' ').trim();
  return text.length === 0 ? '未命名任务' : text;
}

function rateText(rate) {
  return rate === null || rate === undefined ? '暂无计划' : `${Math.round(rate * 100)}%`;
}

function countText(value) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : 0;
}

function categoryIndex(categories) {
  return new Map(
    (Array.isArray(categories) ? categories : [])
      .filter((category) => typeof category?.id === 'string')
      .map((category) => [category.id, String(category.name ?? '').trim()]),
  );
}

function taskLine(task, categoryNames) {
  const title = plainTitle(task?.title);
  const name = typeof task?.categoryId === 'string' ? categoryNames.get(task.categoryId) : '';
  return name ? `- ${title}（${name}）` : `- ${title}`;
}

/* 只把总结需要的最小数据集交给模型：统计数字、完成清单标题和分类名。
   不包含描述、资料、文件、标签颜色等与回顾无关的内容。 */
export function buildSummaryMessages({
  kind = 'week',
  rangeText = '',
  stats = {},
  completedTasks = [],
  categories = [],
  systemPrompt = DEFAULT_AI_SYSTEM_PROMPT,
} = {}) {
  const period = kind === 'month' ? '本月' : '本周';
  const categoryNames = categoryIndex(categories);
  const tasks = Array.isArray(completedTasks) ? completedTasks : [];
  const visibleTasks = tasks.slice(0, MAX_AI_TASKS);
  const truncated = tasks.length > MAX_AI_TASKS;
  const listHeading = truncated
    ? `完成清单（共 ${tasks.length} 条，以下为前 ${MAX_AI_TASKS} 条）：`
    : `完成清单（共 ${tasks.length} 条）：`;
  const list = visibleTasks.length > 0
    ? visibleTasks.map((task) => taskLine(task, categoryNames)).join('\n')
    : '- 暂无完成记录';
  const user = [
    `请根据下面的 WorkTodo 数据，写一份${period}工作总结。`,
    `时间范围：${rangeText}`,
    `统计：实际完成 ${countText(stats.completedCount)} 项；计划任务 ${countText(stats.plannedCount)} 项；完成率 ${rateText(stats.completionRate)}；计划并完成 ${countText(stats.plannedCompletedCount)} 项；历史延期完成 ${countText(stats.carriedOverCompletedCount)} 项；延期 ${countText(stats.postponedCount)} 次；新增任务 ${countText(stats.createdCount)} 项。`,
    listHeading,
    list,
    '',
    '写作要求：',
    '- 用简体中文，客观、具体、克制；',
    '- 先用一句话概括产出，再列 2 到 3 条亮点（每条以「- 」开头），最后给一条可执行的下一步建议；',
    '- 只使用上面给出的数据，不编造任务、数字、原因或评价；',
    '- 如果完成清单为空，就说明这段时间没有完成记录，并给一个重新开始的小步骤；',
    '- 不要输出标题、表格、代码块、链接或表情符号，总长度 180 到 260 字。',
  ].join('\n');

  return [
    { role: 'system', content: typeof systemPrompt === 'string' && systemPrompt.trim().length > 0 ? systemPrompt.trim() : DEFAULT_AI_SYSTEM_PROMPT },
    { role: 'user', content: user },
  ];
}

export class AiSummaryService {
  #getConfig;
  #transport;
  #modelsTransport;
  #fetchImpl;

  constructor({
    getConfig = async () => undefined,
    transport = null,
    modelsTransport = null,
    fetchImpl = null,
  } = {}) {
    this.#getConfig = getConfig;
    this.#transport = transport;
    this.#modelsTransport = modelsTransport;
    this.#fetchImpl = fetchImpl;
  }

  async status() {
    try {
      const config = normalizeAiConfig(await this.#getConfig());
      return {
        available: true,
        configured: isAiConfigured(config),
        enabled: config.enabled,
        model: config.model,
        protocol: config.protocol,
        protocolLabel: AI_PROTOCOL_LABELS[config.protocol] ?? AI_PROTOCOL_LABELS.openai,
      };
    } catch {
      return {
        available: true,
        configured: false,
        enabled: false,
        model: '',
        protocol: 'openai',
        protocolLabel: AI_PROTOCOL_LABELS.openai,
      };
    }
  }

  async generate({ kind = 'week', rangeText = '', stats = {}, completedTasks = [], categories = [] } = {}, { signal = null } = {}) {
    const config = normalizeAiConfig(await this.#getConfig());
    if (config.enabled !== true) {
      throw new AiError('还没有启用 AI 总结，请先在设置中完成配置。');
    }
    if (isAiConfigured(config) !== true) {
      throw new AiError('AI 总结还没有配置完整，请填写接口地址和模型。');
    }
    const messages = buildSummaryMessages({
      kind,
      rangeText,
      stats,
      completedTasks,
      categories,
      systemPrompt: config.systemPrompt,
    });
    const result = await this.#send(config, messages, signal);
    const text = typeof result?.text === 'string' ? result.text.trim() : '';
    if (text.length === 0) {
      throw new AiError('AI 服务没有返回文本，请检查模型名称或接口设置。');
    }
    return {
      text,
      model: result.model ?? config.model,
      protocol: config.protocol,
      protocolLabel: AI_PROTOCOL_LABELS[config.protocol] ?? AI_PROTOCOL_LABELS.openai,
      generatedAt: new Date().toISOString(),
    };
  }

  /* 模型列表是配置辅助能力，不要求保存或启用。
     扩展直接请求目标服务；Web 端由服务器代理，避免浏览器拿不到明文 Key。 */
  async listModels({ config = null, signal = null } = {}) {
    if (typeof this.#modelsTransport === 'function') {
      const models = await this.#modelsTransport({ signal });
      return Array.isArray(models) ? models : [];
    }
    const resolved = normalizeAiConfig(config ?? await this.#getConfig());
    if (resolved.baseUrl.length === 0) {
      throw new AiError('请先填写接口地址。');
    }
    return listAiModels({
      config: resolved,
      signal,
      ...(this.#fetchImpl === null ? {} : { fetchImpl: this.#fetchImpl }),
    });
  }

  async test({ config = null, signal = null } = {}) {
    const resolved = normalizeAiConfig(config ?? await this.#getConfig());
    if (resolved.baseUrl.length === 0 || resolved.model.length === 0) {
      throw new AiError('请先填写接口地址和模型。');
    }
    const messages = [
      { role: 'system', content: '你是连接测试助手，只回复四个字：连接成功。' },
      { role: 'user', content: '请回复：连接成功' },
    ];
    const result = await this.#send(resolved, messages, signal);
    return { text: result?.text ?? '', model: result?.model ?? resolved.model };
  }

  #send(config, messages, signal) {
    if (typeof this.#transport === 'function') {
      return this.#transport({ config, messages, signal });
    }
    return requestAiCompletion({
      config,
      messages,
      signal,
      ...(this.#fetchImpl === null ? {} : { fetchImpl: this.#fetchImpl }),
    });
  }
}
