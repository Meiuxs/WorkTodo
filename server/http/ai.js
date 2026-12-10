import {
  AiError,
  isAiConfigured,
  listAiModels,
  normalizeAiConfig,
  requestAiCompletion,
} from '../../src/services/ai-provider.js';

/**
 * Web 端 AI 代理：读取服务器设置中的 AI 配置，向用户配置的服务发起请求。
 * 密钥只在服务器进程内使用，不通过 HTTP 返回给浏览器。
 */
export function createAiHandler({ settingsRepository, fetchImpl = undefined, timeoutMs = null }) {
  return async function handleAiSummary({ messages }) {
    const settings = await settingsRepository.getSettings() ?? {};
    const config = normalizeAiConfig(settings.aiSummary);
    if (config.enabled !== true) {
      throw new AiError('还没有启用 AI 总结，请先在设置中完成配置。');
    }
    if (isAiConfigured(config) !== true) {
      throw new AiError('AI 总结还没有配置完整，请填写接口地址和模型。');
    }
    const result = await requestAiCompletion({
      config,
      messages,
      ...(fetchImpl === undefined ? {} : { fetchImpl }),
      ...(timeoutMs === null ? {} : { timeoutMs }),
    });
    return { text: result.text, model: result.model };
  };
}

/**
 * Web 端模型发现：与总结共用同一份服务器设置和鉴权规则。
 * 这里不要求模型名或启用状态，只要求接口地址；失败信息直接交给设置页展示。
 */
export function createAiModelsHandler({ settingsRepository, fetchImpl = undefined, timeoutMs = 15_000 }) {
  return async function handleAiModels() {
    const settings = await settingsRepository.getSettings() ?? {};
    const config = normalizeAiConfig(settings.aiSummary);
    if (config.baseUrl.length === 0) {
      throw new AiError('请先填写接口地址并保存。');
    }
    const models = await listAiModels({
      config,
      ...(fetchImpl === undefined ? {} : { fetchImpl }),
      timeoutMs,
    });
    return { models };
  };
}
