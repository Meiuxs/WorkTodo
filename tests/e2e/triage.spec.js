import { test, expect, openDashboard } from './fixtures.js';

async function addInboxTask(page, title) {
  await page.getByLabel('记录一个新事项').fill(title);
  await page.locator('#quick-add-date').selectOption('inbox');
  await page.getByRole('button', { name: '记录', exact: true }).click();
}

test('收集箱分诊可以逐条安排日期并撤销上一步', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addInboxTask(page, '分诊任务甲');
  await addInboxTask(page, '分诊任务乙');

  await page.getByRole('button', { name: '收集箱', exact: true }).click();
  await expect(page.getByRole('heading', { name: /待整理/ })).toBeVisible();
  await page.getByRole('button', { name: '开始整理', exact: true }).click();

  const dialog = page.locator('#triage-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('1 / 2')).toBeVisible();
  const firstTitle = await dialog.locator('[data-triage-title]').textContent();

  // 撤销后同一条任务回到队首，进度也回退。
  await page.keyboard.press('1');
  await expect(dialog.getByText('已安排到')).toBeVisible();
  await page.keyboard.press('u');
  await expect(dialog.locator('[data-triage-title]')).toHaveText(firstTitle);
  await expect(dialog.getByText('1 / 2')).toBeVisible();

  // 第一条安排到明天，第二条安排到今天，验证按键与队列推进。
  await page.keyboard.press('2');
  // 等队列真正推进到第二条再读标题：动作是异步写入，立刻读会拿到上一条的标题。
  await expect(dialog.locator('[data-triage-position]')).toHaveText('2 / 2');
  const secondTitle = await dialog.locator('[data-triage-title]').textContent();
  await page.keyboard.press('1');
  await expect(dialog.getByText('收集箱已整理完。')).toBeVisible();

  await dialog.getByRole('button', { name: '退出整理' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', { name: /待整理/ })).toBeVisible();

  await page.getByRole('button', { name: '今天', exact: true }).click();
  await expect(page.getByRole('button', { name: secondTitle, exact: true })).toBeVisible();
  await page.getByRole('button', { name: '明天', exact: true }).click();
  await expect(page.getByRole('button', { name: firstTitle, exact: true })).toBeVisible();
});

test('分诊遇到带未完成子任务的任务时提示打开详情，不静默级联完成', async ({ extension }) => {
  const page = await openDashboard(extension);
  await addInboxTask(page, '带子任务的收集箱任务');

  await page.getByRole('button', { name: '收集箱', exact: true }).click();
  await page.getByRole('button', { name: '开始整理', exact: true }).click();
  const dialog = page.locator('#triage-dialog');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  // 通过编辑器补一个子任务，再回到分诊按 C。
  await page.getByRole('button', { name: '带子任务的收集箱任务', exact: true }).click();
  const editor = page.locator('#task-editor');
  await editor.locator('[data-editor-group="subtasks"] summary').click();
  await editor.getByLabel('添加子任务').fill('子任务一');
  await editor.getByRole('button', { name: '添加子任务', exact: true }).click();
  await expect(editor.getByRole('button', { name: /子任务一/ })).toBeVisible();
  await editor.getByRole('button', { name: '关闭', exact: true }).click();

  await page.getByRole('button', { name: '开始整理', exact: true }).click();
  await page.keyboard.press('c');
  await expect(dialog.getByText('还有 1 个子任务未完成，请打开任务详情处理。')).toBeVisible();
  await expect(dialog.locator('[data-triage-title]')).toHaveText('带子任务的收集箱任务');
});
