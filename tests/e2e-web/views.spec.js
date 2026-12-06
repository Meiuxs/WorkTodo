import { test, expect } from './fixtures.js';

test('Web 导航暴露周/月/总结且路由可直达', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/week`);
  await expect(page.locator('#page-title')).toHaveText('本周');
  await page.locator('[data-route="month"]').click();
  await expect(page.locator('#page-title')).toHaveText('月历');
  await page.goto(`${webApp.url}dashboard/#/history`);
  await expect(page.locator('#page-title')).toHaveText('总结');
  await expect(page.locator('.review-hero')).toBeVisible();
  await expect(page.locator('[data-ai-card]')).toBeVisible();
  await expect(page.locator('.review-rhythm')).toBeVisible();
});

test('Web 设置页显示外观、快捷键与数据管理', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '快捷键' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'AI 总结' })).toBeVisible();
  await expect(page.locator('[data-ai-save]')).toBeVisible();
  await expect(page.locator('#data-management')).toBeVisible();
  await expect(page.locator('#clear-all-data')).toBeVisible();
  await expect(page.locator('a[href*="welcome"]')).toHaveCount(0);
});

test('Web 主题设置会保存到服务器并跟随系统偏好', async ({ page, webApp }) => {
  // Playwright 默认偏好为浅色，初始主题是 system；每一步都选非初始值，避免空操作造成假阳性。
  const themeSelect = page.getByLabel('主题');
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await themeSelect.selectOption('dark');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // 刷新后仍为深色，且选择框读回 dark：证明主题写入了服务器而不只是当前页面状态。
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(themeSelect).toHaveValue('dark');

  // 系统偏好切到深色后选回跟随系统：选择框记为 system，解析结果为 dark。
  await page.emulateMedia({ colorScheme: 'dark' });
  await themeSelect.selectOption('system');
  await expect(themeSelect).toHaveValue('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

  // system 选择被持久化；系统偏好为浅色时刷新应解析为 light。
  await page.reload();
  await expect(themeSelect).toHaveValue('system');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('另一个工作台页面新增任务后，聚焦本页会刷新', async ({ page, context, webApp }) => {
  const other = await context.newPage();
  await page.goto(`${webApp.url}dashboard/#/today`);
  await other.goto(`${webApp.url}dashboard/#/today`);
  await other.fill('#quick-add-title', '别处新增');
  await other.selectOption('#quick-add-date', 'today');
  await other.click('#quick-add button[type="submit"]');
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('[data-task-id]').filter({ hasText: '别处新增' })).toBeVisible();
});
