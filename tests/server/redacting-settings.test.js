import assert from 'node:assert/strict';
import test from 'node:test';

import { createRedactingSettingsRepository } from '../../server/http/settings.js';

function fakeRepository(initial) {
  let settings = structuredClone(initial);
  return {
    get stored() {
      return settings;
    },
    async getSettings() {
      return settings === undefined ? undefined : structuredClone(settings);
    },
    async saveSettings(next) {
      settings = structuredClone(next);
      return structuredClone(settings);
    },
    async getMetadata() {
      return { lastExportedAt: '2026-12-06T00:00:00.000Z' };
    },
    async saveMetadata() {},
  };
}

test('Web 设置读取会隐藏 API Key 并标记已保存', async () => {
  const inner = fakeRepository({
    theme: 'dark',
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: 'sk-test-key' },
  });
  const repository = createRedactingSettingsRepository(inner);

  const settings = await repository.getSettings();
  assert.equal(settings.theme, 'dark');
  assert.equal(settings.aiSummary.apiKey, '');
  assert.equal(settings.aiSummary.hasApiKey, true);
  assert.equal(inner.stored.aiSummary.apiKey, 'sk-test-key');
});

test('Web 保存空 Key 时沿用服务器上的旧 Key', async () => {
  const inner = fakeRepository({
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: 'sk-test-key' },
  });
  const repository = createRedactingSettingsRepository(inner);

  const saved = await repository.saveSettings({
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'next', apiKey: '', hasApiKey: true },
  });

  assert.equal(inner.stored.aiSummary.apiKey, 'sk-test-key');
  assert.equal(inner.stored.aiSummary.model, 'next');
  assert.equal('hasApiKey' in inner.stored.aiSummary, false);
  assert.equal(saved.aiSummary.apiKey, '');
  assert.equal(saved.aiSummary.hasApiKey, true);
});

test('Web 明确清除 Key 时不会写入一次性标记', async () => {
  const inner = fakeRepository({
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: 'sk-test-key' },
  });
  const repository = createRedactingSettingsRepository(inner);

  const saved = await repository.saveSettings({
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: '', clearApiKey: true },
  });

  assert.equal(inner.stored.aiSummary.apiKey, '');
  assert.equal('clearApiKey' in inner.stored.aiSummary, false);
  assert.equal(saved.aiSummary.hasApiKey, undefined);
});

test('Web 保存新 Key 会替换旧 Key，未提交 AI 设置时保留原配置', async () => {
  const inner = fakeRepository({
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: 'sk-test-key' },
  });
  const repository = createRedactingSettingsRepository(inner);

  await repository.saveSettings({
    aiSummary: { enabled: true, baseUrl: 'https://api.example.com/v1', model: 'demo', apiKey: 'sk-test-key' },
  });
  assert.equal(inner.stored.aiSummary.apiKey, 'sk-test-key');

  await repository.saveSettings({ theme: 'light' });
  assert.equal(inner.stored.aiSummary.apiKey, 'sk-test-key');
  assert.equal(inner.stored.theme, 'light');
});
