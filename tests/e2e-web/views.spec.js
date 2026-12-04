import { test, expect } from './fixtures.js';

test('Web 导航暴露周/月/工作记录且路由可直达', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/week`);
  await expect(page.locator('#page-title')).toHaveText('本周');
  await page.locator('[data-route="month"]').click();
  await expect(page.locator('#page-title')).toHaveText('月历');
  await page.goto(`${webApp.url}dashboard/#/history`);
  await expect(page.locator('#page-title')).toHaveText('工作记录');
});

test('Web 设置页显示外观与快捷键，且不显示数据管理', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '快捷键' })).toBeVisible();
  await expect(page.locator('#data-management')).toHaveCount(0);
  await expect(page.locator('#clear-all-data')).toHaveCount(0);
  await expect(page.locator('a[href*="welcome"]')).toHaveCount(0);
});

test('Web 主题在设置后保存并在刷新后保留', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/settings`);
  // 用非默认值验证真实写回：默认是 system，若选 system 则无法区分“保存生效”与“本来就是默认值”。
  await page.getByLabel('主题').selectOption('light');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  // 再验证 system 会跟随系统偏好：模拟深色后选回跟随系统应解析为 dark。
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.getByLabel('主题').selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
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
