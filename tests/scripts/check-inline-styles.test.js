import assert from 'node:assert/strict';
import test from 'node:test';
import { findInlineStyles } from '../../scripts/check-inline-styles.mjs';

test('dashboard 源码不允许内联 style 属性', async () => {
  const violations = await findInlineStyles('src/dashboard');
  assert.deepEqual(violations, []);
});
