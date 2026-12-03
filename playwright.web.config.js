import { defineConfig } from '@playwright/test';

// Web 工作台 E2E：每个用例由 fixture 启动独立服务器与临时数据目录，
// 不使用扩展实例，也不与扩展 E2E 共享浏览器或数据。
export default defineConfig({
  testDir: './tests/e2e-web',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
});
