import { test, expect, openPopup, openDashboard, openEditorGroup } from './fixtures.js';

test('Popup 默认把新任务安排到今天，Dashboard 今日列表刷新后仍可见', async ({ extension }) => {
  const popup = await openPopup(extension);
  await expect(popup.getByRole('button', { name: '今天', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await popup.getByLabel('记录一个新事项').fill('联系客户');
  await popup.getByRole('button', { name: '添加任务' }).click();
  await expect(popup.locator('#toast')).toContainText('已安排到');
  await expect(popup.getByRole('button', { name: '今天', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(popup.getByRole('button', { name: '打开工作台' })).toBeVisible();

  const dashboard = await openDashboard(extension);
  await expect(dashboard.locator('#today-list')).toContainText('联系客户');
  await expect(dashboard.getByRole('button', { name: '联系客户', exact: true })).toBeVisible();

  await dashboard.reload();
  await expect(dashboard.locator('#today-list')).toContainText('联系客户');
  await expect(dashboard.getByRole('button', { name: '联系客户', exact: true })).toBeVisible();
});

test('Popup 快速新增可直接撤销创建', async ({ extension }) => {
  const popup = await openPopup(extension);
  await popup.getByLabel('记录一个新事项').fill('误记任务');
  await popup.getByRole('button', { name: '添加任务' }).click();
  await popup.getByRole('button', { name: '撤销' }).click();
  await expect(popup.getByText('已撤销创建')).toBeVisible();

  const dashboard = await openDashboard(extension);
  await expect(dashboard.locator('#today-list').getByRole('button', { name: '误记任务' })).toHaveCount(0);
  await dashboard.getByRole('button', { name: '回收站', exact: true }).click();
  await expect(dashboard.getByRole('button', { name: '误记任务' })).toHaveCount(0);
});

test('Popup 完成带子任务的父任务时先确认级联范围', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByLabel('记录一个新事项').fill('Popup 级联父任务');
  await dashboard.locator('#quick-add-date').selectOption('today');
  await dashboard.getByRole('button', { name: '记录', exact: true }).click();
  await dashboard.getByRole('button', { name: 'Popup 级联父任务', exact: true }).click();
  const editor = dashboard.locator('#task-editor');
  await openEditorGroup(dashboard, 'subtasks');
  await editor.getByLabel('添加子任务').fill('Popup 级联子任务');
  await editor.getByRole('button', { name: '添加子任务', exact: true }).click();
  await dashboard.keyboard.press('Escape');
  await expect(editor).toBeHidden();

  const popup = await openPopup(extension);
  const row = popup.locator('.task-row').filter({ hasText: 'Popup 级联父任务' });
  const check = row.getByRole('checkbox', { name: '完成任务' });
  const confirm = popup.locator('#complete-confirm');

  await check.click();
  await expect(confirm).toBeVisible();
  await expect(confirm).toContainText('还有 1 个子任务未完成');
  await expect(confirm.locator('[data-confirm-cancel]')).toBeFocused();
  await confirm.locator('[data-confirm-cancel]').click();
  await expect(confirm).toBeHidden();
  await expect(check).toBeVisible();
  await expect(check).toBeFocused();

  await check.click();
  await confirm.locator('[data-confirm-submit]').click();
  await expect(popup.getByText('已完成父任务和 1 个子任务')).toBeVisible();
});

test('Popup 成功反馈不遮挡底部日期选择', async ({ extension }) => {
  const popup = await openPopup(extension);
  await popup.getByLabel('记录一个新事项').fill('检查反馈位置');
  await popup.getByRole('button', { name: '添加任务' }).click();
  await expect(popup.locator('#toast')).toContainText('已安排到');

  const positions = await popup.evaluate(() => {
    const toast = document.querySelector('#toast').getBoundingClientRect();
    const dateOptions = document.querySelector('.popup__date-options').getBoundingClientRect();
    return { toastTop: toast.top, dateOptionsBottom: dateOptions.bottom };
  });
  expect(positions.toastTop).toBeGreaterThanOrEqual(positions.dateOptionsBottom);
});

test('总结页先显示结论，按需展开本地模板文本', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByRole('button', { name: '总结', exact: true }).click();

  await expect(dashboard.locator('.review-hero')).toBeVisible();
  await expect(dashboard.locator('[data-ai-card]')).toBeVisible();
  await expect(dashboard.locator('[data-local-text]')).toHaveCount(0);

  await dashboard.locator('.review-local > summary').click();
  await dashboard.getByRole('button', { name: '生成本期模板', exact: true }).click();
  await expect(dashboard.locator('[data-local-text]')).toBeVisible();
  await expect(dashboard.getByRole('button', { name: '复制文本', exact: true })).toBeVisible();
});

test('Dashboard 导航按旅程分组且新增反馈提供工作台入口', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await expect(dashboard.getByRole('navigation', { name: '工作台导航' }).getByText('计划', { exact: true })).toBeVisible();
  await expect(dashboard.getByRole('navigation', { name: '工作台导航' }).getByText('任务', { exact: true })).toBeVisible();
});
