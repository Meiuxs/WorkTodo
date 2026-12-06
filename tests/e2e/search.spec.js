import { test, expect, openDashboard } from './fixtures.js';

async function addTodayTask(page, title) {
  await page.getByLabel('记录一个新事项').fill(title);
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
}

test('Ctrl+K 打开全局搜索，回车直接进入任务详情', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addTodayTask(page, '搜索目标甲');
  await addTodayTask(page, '搜索目标乙');

  await page.keyboard.press('Control+K');
  const dialog = page.locator('#search-dialog');
  await expect(dialog).toBeVisible();
  const input = dialog.getByRole('combobox', { name: '查找' });
  await expect(input).toBeFocused();

  await input.fill('搜索目标乙');
  const option = dialog.getByRole('option', { name: /搜索目标乙/ });
  await expect(option).toBeVisible();
  await expect(option).toHaveAttribute('aria-selected', 'true');

  await page.keyboard.press('Enter');
  await expect(dialog).toBeHidden();
  const editor = page.locator('#task-editor');
  await expect(editor).toBeVisible();
  await expect(editor.getByLabel('任务名称')).toHaveValue('搜索目标乙');
  await editor.getByRole('button', { name: '关闭', exact: true }).click();
});

test('搜索没有匹配时给出提示，Esc 关闭后焦点回到原处', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addTodayTask(page, '无关任务');

  const trigger = page.getByLabel('记录一个新事项');
  await trigger.focus();
  await page.keyboard.press('Control+K');
  const dialog = page.locator('#search-dialog');
  await expect(dialog).toBeVisible();

  await dialog.getByRole('combobox', { name: '查找' }).fill('不存在的关键词');
  await expect(dialog.locator('[data-search-message]')).toHaveText('没有找到匹配的任务。');
  await expect(dialog.locator('[data-search-results]')).toBeEmpty();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
});
