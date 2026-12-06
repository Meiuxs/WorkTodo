import { test, expect, openDashboard } from './fixtures.js';

async function addTodayTask(page, title) {
  await page.getByLabel('记录一个新事项').fill(title);
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
}

test('结束今天把未完成任务顺延到明天，并可以整体撤销', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addTodayTask(page, '收尾任务甲');
  await addTodayTask(page, '收尾任务乙');
  await addTodayTask(page, '收尾任务丙');
  await page.getByRole('checkbox', { name: '完成任务：收尾任务乙' }).click();

  await page.getByRole('button', { name: '结束今天', exact: true }).click();
  const dialog = page.locator('#day-close-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-day-close-summary]')).toHaveText('今天完成了 1 项，还有 2 项未完成。');

  await dialog.getByLabel('明天第一件事（可选）').fill('明天的第一件事');
  await dialog.getByRole('button', { name: '结束今天', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已顺延 2 项到明天');
  await expect(page.locator('#toast')).toContainText('明天第一件事已记下');

  // 今天只剩已完成记录，未完成的两项已经离开今日列表。
  await expect(page.getByRole('heading', { name: /今天 · 0/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '收尾任务甲', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '明天', exact: true }).click();
  await expect(page.getByRole('button', { name: '收尾任务甲', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '收尾任务丙', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '明天的第一件事', exact: true })).toBeVisible();

  // 撤销后顺延回今天，新建的“明天第一件事”一并移除。
  await page.locator('#toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('#toast')).toContainText('已撤销收尾');
  await expect(page.getByRole('button', { name: '收尾任务甲', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await expect(page.getByRole('button', { name: '收尾任务甲', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '收尾任务丙', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '明天', exact: true }).click();
  await expect(page.getByRole('button', { name: '明天的第一件事', exact: true })).toHaveCount(0);
});
