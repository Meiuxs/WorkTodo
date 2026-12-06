/**
 * Web 端设置边界：浏览器永远拿不到明文 API Key。
 *
 * 读取时把 `aiSummary.apiKey` 清空，并用 `hasApiKey` 告知界面“服务器已保存 Key”；
 * 保存时如果请求没有带新 Key，则沿用服务器上的旧 Key。明确清除需要带一次性
 * `clearApiKey: true`，该标记不会写入存储。
 */
export function createRedactingSettingsRepository(inner) {
  return {
    async getSettings() {
      return redact(await inner.getSettings());
    },

    async saveSettings(settings) {
      const incoming = structuredClone(settings ?? {});
      const current = await inner.getSettings() ?? {};
      if (incoming.aiSummary === undefined && current.aiSummary !== undefined) {
        incoming.aiSummary = structuredClone(current.aiSummary);
      }
      const ai = incoming.aiSummary;
      if (ai !== null && typeof ai === 'object' && !Array.isArray(ai)) {
        const clearApiKey = ai.clearApiKey === true;
        delete ai.clearApiKey;
        delete ai.hasApiKey;
        const existingKey = typeof current.aiSummary?.apiKey === 'string' ? current.aiSummary.apiKey : '';
        if (clearApiKey) {
          ai.apiKey = '';
        } else if ((typeof ai.apiKey !== 'string' || ai.apiKey.length === 0) && existingKey.length > 0) {
          ai.apiKey = existingKey;
        }
      }
      return redact(await inner.saveSettings(incoming));
    },

    getMetadata() {
      return inner.getMetadata();
    },

    saveMetadata(metadata) {
      return inner.saveMetadata(metadata);
    },
  };
}

function redact(settings) {
  if (settings === null || typeof settings !== 'object') return settings;
  const copy = structuredClone(settings);
  const ai = copy.aiSummary;
  if (ai !== null && typeof ai === 'object' && !Array.isArray(ai)) {
    const hasApiKey = typeof ai.apiKey === 'string' && ai.apiKey.length > 0;
    ai.apiKey = '';
    if (hasApiKey) ai.hasApiKey = true;
    else delete ai.hasApiKey;
  }
  return copy;
}
