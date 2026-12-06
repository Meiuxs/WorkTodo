import { test, expect, openDashboard } from './fixtures.js';

function localDateOffset(days) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

async function addTodayTask(page, title) {
  await page.getByLabel('记录一个新事项').fill(title);
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
}

test('全部任务可以多选后批量改期和移入回收站，并能整体撤销', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addTodayTask(page, '批量任务甲');
  await addTodayTask(page, '批量任务乙');

  await page.getByRole('button', { name: '全部任务' }).click();
  await page.getByRole('button', { name: '批量管理', exact: true }).click();
  const bulkBar = page.locator('#bulk-bar');
  await expect(bulkBar).toBeVisible();
  await expect(bulkBar.getByText('已选 0 项')).toBeVisible();

  // 未选中任何任务时动作按钮不可用，避免空批量的莫名提示。
  await expect(bulkBar.getByRole('button', { name: '应用日期' })).toBeDisabled();
  await expect(bulkBar.getByRole('button', { name: '移入回收站' })).toBeDisabled();

  await page.getByLabel('选择任务：批量任务甲').check();
  await page.getByLabel('选择任务：批量任务乙').check();
  await expect(bulkBar.getByText('已选 2 项')).toBeVisible();

  await bulkBar.locator('[data-bulk-date]').fill(localDateOffset(1));
  await bulkBar.getByRole('button', { name: '应用日期' }).click();
  await expect(page.locator('#toast')).toContainText('已安排 2 项到');
  await expect(page.locator('#toast').getByRole('button', { name: '撤销' })).toBeVisible();

  // 撤销后回到批量操作前的日期，视图也退出批量模式。
  await page.locator('#toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.locator('#toast')).toContainText('已撤销批量操作');
  await expect(page.locator('#bulk-bar')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '批量任务甲', exact: true })).toBeVisible();

  await page.getByRole('button', { name: '批量管理', exact: true }).click();
  await page.getByLabel('选择任务：批量任务甲').check();
  await page.getByLabel('选择任务：批量任务乙').check();
  await page.locator('#bulk-bar').getByRole('button', { name: '移入回收站' }).click();
  await expect(page.locator('#toast')).toContainText('已移入回收站 2 项');
  await expect(page.getByRole('button', { name: '批量任务甲', exact: true })).toHaveCount(0);

  await page.locator('#toast').getByRole('button', { name: '撤销' }).click();
  await expect(page.getByRole('button', { name: '批量任务甲', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '批量任务乙', exact: true })).toBeVisible();
});

test('切换筛选条件后不在结果里的选中项会被移除', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addTodayTask(page, '保留的批量任务');
  await addTodayTask(page, '被筛掉的批量任务');

  await page.getByRole('button', { name: '全部任务' }).click();
  await page.getByRole('button', { name: '批量管理', exact: true }).click();
  await page.getByLabel('选择任务：保留的批量任务').check();
  await page.getByLabel('选择任务：被筛掉的批量任务').check();
  await expect(page.locator('#bulk-bar').getByText('已选 2 项')).toBeVisible();

  await page.getByRole('searchbox', { name: '搜索' }).fill('保留的');
  await expect(page.getByRole('button', { name: '被筛掉的批量任务', exact: true })).toHaveCount(0);
  await expect(page.locator('#bulk-bar').getByText('已选 1 项')).toBeVisible();
  await expect(page.locator('#bulk-bar').getByRole('button', { name: '移入回收站' })).toBeEnabled();
});
