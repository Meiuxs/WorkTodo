import { test, expect } from './fixtures.js';

test('Web 资料视图可创建 URL 资料', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/resources`);
  await expect(page.getByRole('heading', { name: /资料列表/, level: 2 })).toBeVisible();
  const dialog = page.locator('[data-resource-create-dialog]');
  await page.getByRole('button', { name: '立即添加第一份资料' }).click();
  await dialog.getByLabel('资料名称').fill('需求链接');
  await dialog.getByRole('textbox', { name: '网页链接' }).fill('https://example.com/spec');
  await dialog.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByText('需求链接', { exact: true })).toBeVisible();
});

test('资料表单中回车不会隐式提交并关闭弹窗', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/resources`);
  const dialog = page.locator('[data-resource-create-dialog]');
  await page.getByRole('button', { name: '立即添加第一份资料' }).click();
  await dialog.getByLabel('资料类型').selectOption('snippet');
  await dialog.getByLabel('资料名称').fill('回车不关闭');
  await dialog.locator('[data-resource-content]').fill('只输入内容，不点击保存');
  await dialog.getByLabel('资料名称').press('Enter');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('资料名称')).toHaveValue('回车不关闭');
  await expect(dialog.getByRole('button', { name: '保存资料' })).toBeEnabled();
});

test('Web 上传文件资料时强制保存副本且不显示选择项', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/resources`);
  const dialog = page.locator('[data-resource-create-dialog]');
  await page.getByRole('button', { name: '立即添加第一份资料' }).click();
  await dialog.getByLabel('资料类型').selectOption('file');
  await expect(dialog.getByText('保存一份副本（单个文件不超过 20 MB）')).toBeHidden();
  await dialog.getByLabel('资料名称').fill('规格文件');
  await dialog.getByLabel('本地文件', { exact: true }).setInputFiles({
    name: '规格.txt', mimeType: 'text/plain', buffer: Buffer.from('hello'),
  });
  await dialog.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByText('规格文件', { exact: true })).toBeVisible();
  // 只断言标题无法证明强制副本：卡片类型必须标出「已保存副本」。
  await expect(page.locator('[data-resource-id]').filter({ hasText: '规格文件' }))
    .toContainText('本地文件 · 已保存副本');
});

test('Web 任务行显示资料计数', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/today`);
  await page.fill('#quick-add-title', '带资料的任务');
  await page.selectOption('#quick-add-date', 'today');
  await page.click('#quick-add button[type="submit"]');
  await page.evaluate(async () => {
    const config = await (await fetch('/api/v1/config')).json();
    const send = async (repo, method, args) => {
      const response = await fetch('/api/v1/data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-WorkTodo-Token': config.token },
        body: JSON.stringify({ repo, method, args }),
      });
      const body = await response.json();
      if (!body.ok) throw new Error(body.error.message);
      return body.result;
    };
    const now = new Date().toISOString();
    await send('resources', 'create', [{
      id: 'r-count', type: 'url', title: '规范', note: '', url: 'https://example.com/',
      fileName: null, mimeType: null, size: null, content: null, storageMode: null,
      revision: 0, createdAt: now, updatedAt: now, blob: null, copyIncluded: null,
    }]);
    const tasks = await send('tasks', 'list', []);
    const task = tasks.find((item) => item.title === '带资料的任务');
    await send('resources', 'attachTask', [task.id, 'r-count']);
  });
  await page.reload();
  await expect(page.locator('[data-task-id]').filter({ hasText: '带资料的任务' }))
    .toContainText('资料 1');
});
