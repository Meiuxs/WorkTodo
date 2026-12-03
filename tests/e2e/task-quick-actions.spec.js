import { test, expect, openDashboard } from './fixtures.js';

test('桌面任务行悬停时直接露出星标与改期快捷操作', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('外露快捷操作任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  const row = page.locator('[data-task-id]').filter({ hasText: '外露快捷操作任务' });
  await row.hover();
  const quickActions = row.locator('.task__quick-actions');
  await expect(quickActions).toBeVisible();
  await expect(quickActions.getByRole('button', { name: '加星标', exact: true })).toBeVisible();
  await expect(quickActions.getByRole('button', { name: '安排明天', exact: true })).toBeVisible();
  await expect(row.locator('summary[aria-label^="更多任务操作"]')).toBeVisible();

  await quickActions.getByRole('button', { name: '加星标', exact: true }).click();
  await expect(page.getByText('已加星标')).toBeVisible();
  await expect(row.locator('.task__quick-actions button[data-action="set-starred"]')).toHaveAttribute('aria-label', '取消星标');
  const toastPlacement = await page.locator('#toast').evaluate((node) => ({
    right: getComputedStyle(node).right,
  }));
  expect(toastPlacement.right).not.toBe('auto');

  await quickActions.getByRole('button', { name: '安排明天', exact: true }).click();
  await expect(page.getByText('已安排到')).toBeVisible();
  await expect(row).toHaveCount(0);
  await page.getByRole('button', { name: '明天', exact: true }).click();
  await expect(page.getByRole('button', { name: '外露快捷操作任务', exact: true })).toBeVisible();
});

test('从补充详情保存任务后快速输入框不再保留草稿', async ({ extension }) => {
  const page = await openDashboard(extension);
  const input = page.getByLabel('记录一个新事项');
  await input.fill('草稿转正式任务');
  await page.getByRole('button', { name: '补充详情', exact: true }).click();

  const editor = page.locator('#task-editor');
  await expect(editor.getByLabel('任务名称')).toHaveValue('草稿转正式任务');
  await page.getByRole('button', { name: '保存任务', exact: true }).click();

  await expect(editor).toBeHidden();
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: '草稿转正式任务', exact: true })).toBeVisible();
});

test('快捷安排到未来日期会计入工作记录的延期次数', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('延期统计任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  const row = page.locator('[data-task-id]').filter({ hasText: '延期统计任务' });
  await row.hover();
  await row.locator('.task__quick-actions [data-action="postpone"]').click();
  await expect(page.getByText('已安排到')).toBeVisible();

  await page.getByRole('button', { name: '工作记录', exact: true }).click();
  const metric = page.locator('.report-metrics > div').filter({ hasText: '延期次数' });
  await expect(metric).toContainText('1');
});
