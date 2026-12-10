import { test, expect, openDashboard, openEditorGroup } from './fixtures.js';

test('任务可以关联网页资料、文本片段和本地文件元数据', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByLabel('记录一个新事项').fill('准备评审');
  await dashboard.locator('#quick-add-date').selectOption('today');
  await dashboard.getByRole('button', { name: '记录', exact: true }).click();

  const task = dashboard.getByRole('button', { name: '准备评审', exact: true });
  await task.click();
  const editor = dashboard.getByRole('dialog').first();
  await openEditorGroup(dashboard, 'resources');
  await editor.getByRole('button', { name: '添加资料' }).click();

  const resourceDialog = dashboard.getByRole('dialog').last();
  await resourceDialog.getByLabel('资料类型').selectOption('url');
  await resourceDialog.getByLabel('资料名称').fill('评审规范');
  await resourceDialog.getByLabel('网页链接').fill('https://example.com/review');
  await resourceDialog.getByRole('button', { name: '保存资料' }).click();
  await expect(editor.getByText('评审规范')).toBeVisible();
  await expect(editor.getByText('相关资料 1')).toBeVisible();
  const urlRow = editor.locator('[data-resource-row]').filter({ hasText: '评审规范' });
  await expect(urlRow).toContainText('https://example.com/review');
  await expect(urlRow.locator('[data-resource-open]')).toHaveAttribute('href', 'https://example.com/review');

  await editor.getByRole('button', { name: '添加资料' }).click();
  const snippetDialog = dashboard.getByRole('dialog').last();
  await snippetDialog.getByLabel('资料类型').selectOption('snippet');
  await snippetDialog.getByLabel('资料名称').fill('会议结论');
  await snippetDialog.getByLabel('文本片段').fill('先确认接口负责人');
  await snippetDialog.getByRole('button', { name: '保存资料' }).click();
  await expect(editor.getByText('会议结论')).toBeVisible();
  await expect(editor.getByText('相关资料 2')).toBeVisible();

  await editor.getByRole('button', { name: '添加资料' }).click();
  const fileDialog = dashboard.getByRole('dialog').last();
  await fileDialog.getByLabel('资料类型').selectOption('file');
  await fileDialog.locator('[data-resource-file]').setInputFiles({ name: '评审记录.txt', mimeType: 'text/plain', buffer: Buffer.from('记录') });
  await fileDialog.getByRole('button', { name: '保存资料' }).click();
  await expect(editor.locator('[data-resource-row]').filter({ hasText: '评审记录.txt' })).toBeVisible();
  await expect(editor.getByText('相关资料 3')).toBeVisible();
});

test('任务资料区可以搜索并关联已有资料', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByLabel('记录一个新事项').fill('整理外部规范');
  await dashboard.locator('#quick-add-date').selectOption('today');
  await dashboard.getByRole('button', { name: '记录', exact: true }).click();

  // 先在资料收集箱里准备一份未被关联的资料。
  await dashboard.getByRole('button', { name: '资料收集箱' }).click();
  await dashboard.getByRole('button', { name: '立即添加第一份资料', exact: true }).click();
  const createDialog = dashboard.locator('[data-resource-create-dialog]');
  await createDialog.getByLabel('资料名称').fill('外部规范');
  await createDialog.locator('[data-resource-url]').fill('https://example.com/external');
  await createDialog.getByRole('button', { name: '保存资料' }).click();
  await expect(dashboard.locator('[data-resource-id]').filter({ hasText: '外部规范' })).toBeVisible();

  await dashboard.getByRole('button', { name: '今天', exact: true }).click();
  await dashboard.getByRole('button', { name: '整理外部规范', exact: true }).click();
  const editor = dashboard.locator('#task-editor');
  await openEditorGroup(dashboard, 'resources');
  await expect(editor.getByRole('button', { name: '关联已有资料', exact: true })).toBeVisible();
  await editor.getByRole('button', { name: '关联已有资料', exact: true }).click();

  const picker = dashboard.locator('#resource-dialog');
  await expect(picker.locator('[data-resource-existing-search]')).toBeFocused();
  await picker.locator('[data-resource-existing-search]').fill('外部');
  await expect(picker.locator('[data-resource-existing-id]')).toHaveCount(1);
  await picker.locator('[data-resource-existing-id]').click();

  const row = editor.locator('[data-resource-row]').filter({ hasText: '外部规范' });
  await expect(row).toBeVisible();
  await expect(row.locator('[data-resource-open]')).toHaveAttribute('href', 'https://example.com/external');
  await expect(editor.getByText('相关资料 1')).toBeVisible();
});
