import assert from 'node:assert/strict';
import test from 'node:test';
import { pickRoute } from '../../src/dashboard/capabilities.js';

test('未启用的路由回退到 today', () => {
  const capabilities = { views: ['today', 'inbox', 'settings'] };
  assert.equal(pickRoute('week', capabilities), 'today');
  assert.equal(pickRoute('settings', capabilities), 'settings');
  assert.equal(pickRoute('unknown', capabilities), 'today');
});
