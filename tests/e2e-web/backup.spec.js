import { test, expect } from './fixtures.js';

const NOW = '2026-12-04T08:00:00.000Z';

function localToday() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function minimalBackup(title) {
  const today = localToday();
  return {
    schemaVersion: 2,
    appVersion: '1.10.0',
    exportedAt: NOW,
    tasks: [{
      id: '11111111-1111-4111-8111-111111111111',
      title,
      description: '',
      priority: 'none',
      categoryId: null,
      parentId: null,
      tagIds: [],
      seriesId: null,
      occurrenceKey: null,
      scheduledDate: today,
      firstScheduledDate: today,
      startTime: null,
      dueTime: null,
      lifecycle: 'todo',
      revision: 0,
      createdAt: NOW,
      updatedAt: NOW,
      completedAt: null,
      cancelledAt: null,
      trashedAt: null,
    }],
    categories: [],
    events: [],
    tags: [],
    recurringTemplates: [],
    resources: [],
    taskResources: [],
    resourceCopyWarnings: 0,
    settings: {},
  };
}

test('设置页导出 JSON 备份触发下载', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await expect(page.locator('#data-management')).toBeVisible();
  // Web 端没有 CSV 服务，按钮不应渲染。
  await expect(page.locator('#export-csv')).toHaveCount(0);

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-backup').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.json$/);
});

test('上传最小备份后确认导入，今日列表出现任务', async ({ page, webApp }) => {
  const title = '导入的备份任务';
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await page.locator('#import-file').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(minimalBackup(title))),
  });

  await expect(page.getByText(/任务 1 · 分类 0 · 事件 0 · 资料 0/)).toBeVisible();
  await page.locator('#confirm-import').click();
  await expect(page.locator('#import-confirm')).toBeVisible();
  await page.locator('#import-confirm').getByRole('button', { name: '确认导入' }).click();
  await expect(page.getByText(/导入完成：1 个任务/)).toBeVisible();

  await page.locator('[data-route="today"]').click();
  await expect(page.locator('[data-task-id]').filter({ hasText: title })).toBeVisible();
});

test('清除所有数据后任务消失', async ({ page, webApp }) => {
  const title = '待清除的备份任务';
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await page.locator('#import-file').setInputFiles({
    name: 'backup.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(minimalBackup(title))),
  });
  await expect(page.getByText(/任务 1 · 分类 0/)).toBeVisible();
  await page.locator('#confirm-import').click();
  await page.locator('#import-confirm').getByRole('button', { name: '确认导入' }).click();
  await expect(page.getByText(/导入完成：1 个任务/)).toBeVisible();

  await page.locator('#clear-all-data').click();
  await expect(page.locator('#clear-all-dialog')).toBeVisible();
  await page.locator('#clear-all-dialog').getByRole('button', { name: '清除所有数据' }).click();
  await expect(page.getByText(/已清除全部本地数据/)).toBeVisible();

  await page.locator('[data-route="today"]').click();
  await expect(page.locator('[data-task-id]').filter({ hasText: title })).toHaveCount(0);
});
