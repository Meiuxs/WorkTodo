import { test, expect, openDashboard } from './fixtures.js';

async function addTodayTask(page, title) {
  await page.getByLabel('记录一个新事项').fill(title);
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
}

test('本地快照每天自动创建，手动创建后可恢复整库数据', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addTodayTask(page, '快照前任务');

  await page.getByRole('button', { name: '设置', exact: true }).click();
  const block = page.locator('#snapshot-block');
  await expect(block).toBeVisible();
  await expect(block.locator('.snapshot-row').first()).toBeVisible();
  const before = await block.locator('.snapshot-row').count();

  await block.getByRole('button', { name: '立即创建快照' }).click();
  await expect(page.locator('#toast')).toContainText('已创建本地快照');
  await expect(block.locator('.snapshot-row')).toHaveCount(before + 1);

  // 快照之后再加一条任务，恢复时应回到创建快照时的状态。
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await addTodayTask(page, '快照后任务');
  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.locator('#snapshot-block .snapshot-row').first().getByRole('button', { name: '恢复' }).click();

  const confirm = page.locator('#confirm-dialog');
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('恢复这份本地快照？');
  await confirm.getByRole('button', { name: '恢复快照', exact: true }).click();
  await expect(page.locator('#toast')).toContainText('已恢复本地快照');

  await page.getByRole('button', { name: '今天', exact: true }).click();
  await expect(page.getByRole('button', { name: '快照前任务', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '快照后任务', exact: true })).toHaveCount(0);
});
