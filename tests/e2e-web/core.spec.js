import { test, expect } from './fixtures.js';

test('快速新增、安排今天并完成', async ({ page, webApp }) => {
  const errors = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  await page.goto(`${webApp.url}dashboard/`);
  await page.fill('#quick-add-title', '写周报');
  await page.selectOption('#quick-add-date', 'today');
  await page.click('#quick-add button[type="submit"]');
  // 任务标题会同时出现在“下一步”摘要与任务行里，用任务行定位避免 strict 冲突。
  const row = page.locator('[data-task-id]').filter({ hasText: '写周报' });
  await expect(row).toBeVisible();
  await page.getByRole('checkbox', { name: /^完成任务：/ }).first().click();
  await expect(page.locator('#toast')).toContainText('已完成任务');
  expect(errors.filter((text) => text.includes('Content Security Policy'))).toEqual([]);
});

test('未知路由回退到今日', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/unknown`);
  await expect(page.locator('#page-title')).toHaveText('今日工作');
  await expect(page.locator('[data-route="today"]')).toBeVisible();
  await expect(page.locator('#view-root')).not.toBeEmpty();
});

test('Web 设置页渲染分类、标签、外观、快捷键与数据管理且无脚本错误', async ({ page, webApp }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '分类' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '标签' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '快捷键' })).toBeVisible();
  await expect(page.locator('#data-management')).toBeVisible();
  await expect(page.locator('#clear-all-data')).toBeVisible();
  expect(pageErrors).toEqual([]);
});

test('空状态插画在严格 CSP 下显示且无 CSP 违规', async ({ page, webApp }) => {
  const cspViolations = [];
  page.on('console', (message) => {
    if (message.text().includes('Content Security Policy')) cspViolations.push(message.text());
  });
  await page.goto(`${webApp.url}dashboard/#/today`);
  await expect(page.locator('.empty-state__art').first()).toBeVisible();
  expect(cspViolations).toEqual([]);
});

test('Web 删除分类与标签后任务归属被清空并生成事件', async ({ page, webApp }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${webApp.url}dashboard/#/settings`);

  // 通过公开的 HTTP 指令端点预置分类、标签与任务，避免依赖编辑抽屉的交互细节。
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
    const today = now.slice(0, 10);
    await send('tasks', 'createCategory', [{ id: 'c-web', name: '网页分类' }]);
    await send('tags', 'create', [{ id: 't-web', name: '网页标签', createdAt: now, updatedAt: now }]);
    await send('tasks', 'create', [{
      id: 'task-web', title: '网页任务', description: '', priority: 'none',
      categoryId: 'c-web', parentId: null, tagIds: ['t-web'], seriesId: null, occurrenceKey: null,
      scheduledDate: today, firstScheduledDate: today,
      startTime: null, dueTime: null, lifecycle: 'todo', revision: 0,
      createdAt: now, updatedAt: now, completedAt: null, trashedAt: null,
    }, { id: 'e-web', taskId: 'task-web', type: 'CREATE', occurredAt: now, detail: null }]);
  });

  await page.reload();
  // 删除对话框关闭后仍保留 data-category-id（记录待删分类），断言限定在分类列表内。
  await page.locator('.category-list [data-category-id="c-web"] [data-category-action="delete"]').click();
  await page.locator('#delete-category-dialog button[value="confirm"]').click();
  await expect(page.locator('.category-list [data-category-id="c-web"]')).toHaveCount(0);

  await page.locator('[data-tag-delete="t-web"]').click();
  await page.locator('#confirm-dialog button[value="confirm"]').click();
  await expect(page.locator('[data-tag-delete="t-web"]')).toHaveCount(0);

  const state = await page.evaluate(async () => {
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
    const task = await send('tasks', 'get', ['task-web']);
    const events = await send('tasks', 'listEventsByOccurredAt', ['2000-01-01T00:00:00.000Z', '2100-01-01T00:00:00.000Z']);
    return {
      categoryId: task.categoryId,
      tagIds: task.tagIds,
      lifecycle: task.lifecycle,
      taskEvents: events.filter((event) => event.taskId === 'task-web').length,
    };
  });
  expect(state.categoryId).toBeNull();
  expect(state.tagIds).toEqual([]);
  expect(state.lifecycle).toBe('todo');
  expect(state.taskEvents).toBeGreaterThanOrEqual(3);
  expect(pageErrors).toEqual([]);
});
