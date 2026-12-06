import { test, expect, openDashboard, openEditorGroup } from './fixtures.js';

test('页面快捷键可以导航并聚焦快速新增', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.locator('#page-title').click();
  await page.keyboard.press('w');
  await expect(page.locator('#page-title')).toHaveText('本周');
  await page.keyboard.press('n');
  await expect(page.getByLabel('记录一个新事项')).toBeFocused();
  await page.keyboard.press('a');
  await page.keyboard.press('f');
  await expect(page.locator('#page-title')).toHaveText('本周');
  await page.getByRole('button', { name: '全部任务', exact: true }).click();
  await page.keyboard.press('f');
  await expect(page.getByLabel('搜索')).toBeFocused();
});

test('F 快捷键可以从任意页面打开全部任务并聚焦搜索', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.locator('#page-title').click();
  await page.keyboard.press('f');
  await expect(page.locator('#page-title')).toHaveText('全部任务');
  await expect(page.getByLabel('搜索')).toBeFocused();
});

test('任务编辑器可以创建重复任务模板和首个实例', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByRole('button', { name: '补充详情', exact: true }).click();
  await page.getByLabel('任务名称').fill('每周复盘');
  const scheduledDate = await page.evaluate(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return date.toISOString().slice(0, 10);
  });
  await page.locator('#task-editor input[name="scheduledDate"]').fill(scheduledDate);
  await openEditorGroup(page, 'recurring');
  await page.getByLabel('按规则自动创建下一项').check();
  await page.locator('#task-editor select[name="recurrenceFrequency"]').selectOption('weekly');
  await page.locator('#task-editor input[name="recurrenceInterval"]').fill('1');
  await page.getByRole('button', { name: '保存任务', exact: true }).click();

  const snapshot = await page.evaluate(async () => {
    const { RecurringTemplateRepository } = await import('../data/recurring-template-repository.js');
    const { TaskRepository } = await import('../data/task-repository.js');
    return {
      templates: await new RecurringTemplateRepository().list(),
      tasks: await new TaskRepository().list(),
    };
  });
  expect(snapshot.templates).toHaveLength(1);
  expect(snapshot.templates[0].recurrence).toEqual({ frequency: 'weekly', interval: 1 });
  expect(snapshot.templates[0].title).toBe('每周复盘');
  expect(snapshot.tasks.some((task) => task.title === '每周复盘' && task.seriesId === snapshot.templates[0].id)).toBe(true);
});

test('真实 IndexedDB 10,000 条任务可正确搜索和统计', async ({ extension }) => {
  test.setTimeout(120_000);
  const page = await openDashboard(extension);
  const result = await page.evaluate(async () => {
    const { TaskRepository } = await import('../data/task-repository.js');
    const { StatisticsService } = await import('../services/statistics-service.js');
    const localNoon = new Date(2026, 8, 17, 12).toISOString();
    const tasks = Array.from({ length: 10_000 }, (_, index) => {
      const id = `bulk-task-${String(index).padStart(5, '0')}`;
      const completed = index % 20 === 0;
      return {
        id,
        title: `批量任务 ${id}`,
        description: '',
        starred: false,
        priority: 'none',
        categoryId: null,
        parentId: null,
        tagIds: [],
        seriesId: null,
        occurrenceKey: null,
        scheduledDate: '2026-09-17',
        firstScheduledDate: '2026-09-17',
        startTime: null,
        dueTime: null,
        lifecycle: completed ? 'completed' : 'todo',
        revision: 0,
        createdAt: localNoon,
        updatedAt: localNoon,
        completedAt: completed ? localNoon : null,
        cancelledAt: null,
        trashedAt: null,
      };
    });
    const repository = new TaskRepository();
    await repository.replaceAll({
      tasks,
      categories: [],
      events: [],
      tags: [],
      recurringTemplates: [],
    });

    const matches = await repository.search('批量任务');
    const statistics = await new StatisticsService(repository).daily('2026-09-17');
    return {
      ids: matches.map(({ id }) => id),
      completedCount: statistics.completedCount,
      completionRate: statistics.completionRate,
      createdCount: statistics.createdCount,
      plannedCompletedCount: statistics.plannedCompletedCount,
      plannedCount: statistics.plannedCount,
    };
  });

  expect(result.ids).toEqual(
    Array.from({ length: 10_000 }, (_, index) => `bulk-task-${String(index).padStart(5, '0')}`),
  );
  expect(result).toMatchObject({
    completedCount: 500,
    completionRate: 0.05,
    createdCount: 10_000,
    plannedCompletedCount: 500,
    plannedCount: 10_000,
  });
});

test('全部任务长列表支持分段加载、搜索和键盘操作', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.evaluate(async () => {
    const { TaskRepository } = await import('../data/task-repository.js');
    const localNoon = new Date(2026, 8, 17, 12).toISOString();
    const tasks = Array.from({ length: 1_000 }, (_, index) => ({
      id: `ui-bulk-${index}`,
      title: `界面批量任务 ${index}`,
      description: '',
      starred: false,
      priority: 'none',
      categoryId: null,
      parentId: null,
      tagIds: [],
      seriesId: null,
      occurrenceKey: null,
      scheduledDate: null,
      firstScheduledDate: null,
      startTime: null,
      dueTime: null,
      lifecycle: 'todo',
      revision: 0,
      createdAt: localNoon,
      updatedAt: localNoon,
      completedAt: null,
      cancelledAt: null,
      trashedAt: null,
    }));
    await new TaskRepository().replaceAll({ tasks, categories: [], events: [], tags: [], recurringTemplates: [] });
  });
  await page.getByRole('button', { name: '全部任务', exact: true }).click();
  await expect(page.locator('.task-list > .task')).toHaveCount(200);
  await expect(page.getByRole('button', { name: /加载更多/ })).toBeVisible();
  await page.getByRole('button', { name: /加载更多/ }).click();
  await expect(page.locator('.task-list > .task')).toHaveCount(400);
  await page.getByLabel('搜索').fill('界面批量任务 999');
  await expect(page.locator('.task-list > .task')).toHaveCount(1);
  await page.locator('.task__title').focus();
  await page.keyboard.press('d');
  await expect(page.locator('.task__menu [data-menu-section="date"] button').first()).toBeFocused();
});

test('本周视图展示今天所在周的计划任务', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('本周计划事项');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  await page.getByRole('button', { name: '本周', exact: true }).click();
  await expect(page.locator('#page-title')).toHaveText('本周');
  await expect(page.getByRole('heading', { name: /本周计划/ })).toBeVisible();
  await expect(page.getByRole('button', { name: '本周计划事项' })).toBeVisible();
});

test('本周视图只展示有计划的日期卡片', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('只展示计划日期');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  await page.getByRole('button', { name: '本周', exact: true }).click();
  await expect(page.locator('.week-day')).toHaveCount(1);
  await expect(page.locator('.week-empty')).toHaveCount(0);
  await expect(page.getByText('这一天没有计划。')).toHaveCount(0);
});

test('月历展示当前月份任务并支持切换月份', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('月历任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  await page.getByRole('button', { name: '月历', exact: true }).click();
  await expect(page.locator('#page-title')).toHaveText('月历');
  await expect(page.locator('.month-grid')).toBeVisible();
  await expect(page.getByRole('button', { name: '月历任务', exact: true })).toBeVisible();
  const currentMonth = await page.locator('[data-month-label]').textContent();
  await page.getByRole('button', { name: '下个月', exact: true }).click();
  await expect(page.locator('[data-month-label]')).not.toHaveText(currentMonth);
});

test('月历月份标题两侧紧邻翻页按钮', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByRole('button', { name: '月历', exact: true }).click();
  const nav = page.locator('.month-nav');
  await expect(nav.locator('[data-month-label]')).toBeVisible();

  const structure = await nav.evaluate((node) => ({
    // h2 没有 data-month-nav，这里补空串，让顺序断言读起来是一串结构标记。
    children: [...node.children].map((child) => `${child.tagName.toLowerCase()}${child.dataset.monthNav ?? ''}`),
    prevLabel: node.querySelector('[data-month-nav="-1"]')?.getAttribute('aria-label'),
    nextLabel: node.querySelector('[data-month-nav="1"]')?.getAttribute('aria-label'),
  }));
  // 顺序固定为「上个月 → 月份标题 → 下个月」：翻页控件与被翻页的标题必须相邻。
  expect(structure.children).toEqual(['button-1', 'h2', 'button1']);
  expect(structure.prevLabel).toBe('上个月');
  expect(structure.nextLabel).toBe('下个月');
});

test('翻到其他月份后可以一键回到今天', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByRole('button', { name: '月历', exact: true }).click();
  const label = page.locator('[data-month-label]');
  const currentMonth = await label.textContent();
  const backToToday = page.getByRole('button', { name: '回到今天', exact: true });
  // 已经在当前月时不出现多余的返回入口。
  await expect(backToToday).toHaveCount(0);

  await page.getByRole('button', { name: '下个月', exact: true }).click();
  await expect(label).not.toHaveText(currentMonth);
  await expect(backToToday).toBeVisible();

  await backToToday.click();
  await expect(label).toHaveText(currentMonth);
  await expect(backToToday).toHaveCount(0);
});

test('月历用层级与整格反馈区分当前月、跨月日期和当前操作位置', async ({ extension }) => {
  const page = await openDashboard(extension);
  const focusDate = await page.evaluate(() => {
    const now = new Date();
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() === 1 ? 2 : 1);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  });
  await page.evaluate(async (scheduledDate) => {
    const { TaskRepository } = await import('../data/task-repository.js');
    const { TaskService } = await import('../services/task-service.js');
    await new TaskService(new TaskRepository()).create({ title: '月历焦点反馈任务', scheduledDate });
  }, focusDate);

  await page.getByRole('button', { name: '月历', exact: true }).click();
  await expect(page.locator('.month-weekday').first()).toBeVisible();

  const headerWeight = await page.locator('.month-weekday').first().evaluate((node) => Number(getComputedStyle(node).fontWeight));
  expect(headerWeight).toBeGreaterThanOrEqual(600);

  const mutedDate = page.locator('.month-day--muted h3').first();
  await expect(mutedDate).toBeVisible();
  expect(await mutedDate.evaluate((node) => Number(getComputedStyle(node).opacity))).toBeLessThan(1);

  const activeCell = page.locator(`[data-date="${focusDate}"]`);
  const taskButton = activeCell.getByRole('button', { name: '月历焦点反馈任务', exact: true });
  await expect(taskButton).toBeVisible();
  expect(await activeCell.evaluate((node) => node.classList.contains('month-day--muted'))).toBe(false);

  await activeCell.hover();
  expect(await activeCell.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgba(39, 107, 108, 0.07)');

  await page.mouse.move(0, 0);
  await taskButton.focus();
  expect(await activeCell.evaluate((node) => getComputedStyle(node).backgroundColor)).toBe('rgba(39, 107, 108, 0.07)');
});

test('月历格最多显示三条任务并提供“更多”当日弹窗', async ({ extension }) => {
  const page = await openDashboard(extension);
  const today = await page.evaluate(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  });
  await page.evaluate(async (date) => {
    const { TaskRepository } = await import('../data/task-repository.js');
    const { TaskService } = await import('../services/task-service.js');
    const service = new TaskService(new TaskRepository());
    for (const title of ['月历超长标题任务需要单行截断显示', '月历任务二', '月历任务三', '月历任务四', '月历任务五']) {
      await service.create({ title, scheduledDate: date });
    }
  }, today);

  await page.getByRole('button', { name: '月历', exact: true }).click();
  const cell = page.locator(`[data-date="${today}"]`);
  await expect(cell.locator('.task')).toHaveCount(3);
  // 日期格右上角仍是当日任务总数，而不是可见条数。
  await expect(cell.locator('.month-day__count')).toHaveText('5');

  const longTitle = '月历超长标题任务需要单行截断显示';
  const titleStyle = await cell.locator('.task__title').filter({ hasText: longTitle }).evaluate((node) => ({
    whiteSpace: getComputedStyle(node).whiteSpace,
    textOverflow: getComputedStyle(node).textOverflow,
    fullTitle: node.getAttribute('title'),
  }));
  expect(titleStyle.whiteSpace).toBe('nowrap');
  expect(titleStyle.textOverflow).toBe('ellipsis');
  expect(titleStyle.fullTitle).toBe(longTitle);

  // 完成控件必须是方形复选框，不能再用圆形（圆形会被读成单选）。
  expect(await cell.locator('.task__check').first().evaluate((node) => getComputedStyle(node).borderRadius)).not.toContain('%');

  const more = cell.getByRole('button', { name: /的全部 5 项任务$/ });
  await expect(more).toHaveText('+2 更多');
  await more.click();

  const dialog = page.locator('#month-day-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('.task')).toHaveCount(5);
  await expect(dialog.getByRole('button', { name: '月历任务五', exact: true })).toBeVisible();
  await dialog.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(dialog).toBeHidden();
});

test('月历在 390px 下可键盘打开任务且没有横向溢出', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('记录一个新事项').fill('键盘月历任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  await page.getByRole('button', { name: '月历', exact: true }).click();
  await expect(page.locator('[data-month-label]')).toBeVisible();
  await expect(page.locator('.month-day .task__status')).toBeVisible();

  const taskButton = page.getByRole('button', { name: '键盘月历任务', exact: true });
  await taskButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#task-editor')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(taskButton).toBeFocused();

  const layout = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.month-week')];
    return {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      cellCounts: rows.map((row) => row.children.length),
      columnCounts: rows.map((row) => getComputedStyle(row).gridTemplateColumns.split(' ').length),
    };
  });
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
  expect(layout.cellCounts.every((count) => count === 7)).toBe(true);
  expect(layout.columnCounts.every((count) => count === 7)).toBe(true);
});

test('月历连续切换月份时旧请求不会覆盖最新月份', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByRole('button', { name: '月历', exact: true }).click();
  await expect(page.locator('.month-grid')).toBeVisible();

  const initialMonth = await page.locator('[data-month-label]').textContent();
  const expectedMonth = await page.evaluate((label) => {
    const match = label.match(/(\d{4})年(\d{1,2})月/);
    if (match === null) throw new Error(`无法解析月份: ${label}`);
    return new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' })
      .format(new Date(Number(match[1]), Number(match[2]) - 1 + 2, 1));
  }, initialMonth);

  await page.evaluate(async () => {
    window.__monthQueryResults = [];
    const { TaskQueryService } = await import('../services/task-query-service.js');
    const originalMonth = TaskQueryService.prototype.month;
    let callCount = 0;
    TaskQueryService.prototype.month = async function delayedMonth(anchorDate) {
      const call = ++callCount;
      const delay = call === 1 ? 500 : call === 2 ? 25 : 0;
      await new Promise((resolve) => setTimeout(resolve, delay));
      const result = await originalMonth.call(this, anchorDate);
      window.__monthQueryResults.push({ call, month: anchorDate.slice(0, 7) });
      return result;
    };
  });

  const nextMonth = page.getByRole('button', { name: '下个月', exact: true });
  await nextMonth.click();
  await nextMonth.click();
  await expect.poll(() => page.evaluate(() => window.__monthQueryResults.length)).toBe(2);

  await expect(page.locator('[data-month-label]')).toHaveText(expectedMonth);
});

test('月历旧月份请求失败时静默丢弃', async ({ extension }) => {
  const page = await openDashboard(extension);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.getByRole('button', { name: '月历', exact: true }).click();
  await expect(page.locator('.month-grid')).toBeVisible();

  await page.evaluate(async () => {
    window.__planningErrors = [];
    window.__monthQueryState = { failures: 0, successes: 0 };
    window.addEventListener('unhandledrejection', (event) => {
      window.__planningErrors.push(event.reason?.message ?? String(event.reason));
    });
    const { TaskQueryService } = await import('../services/task-query-service.js');
    const originalMonth = TaskQueryService.prototype.month;
    let callCount = 0;
    TaskQueryService.prototype.month = async function delayedMonth(anchorDate) {
      const call = ++callCount;
      await new Promise((resolve) => setTimeout(resolve, call === 1 ? 500 : 25));
      if (call === 1) {
        window.__monthQueryState.failures += 1;
        throw new Error('旧月份查询失败');
      }
      const result = await originalMonth.call(this, anchorDate);
      window.__monthQueryState.successes += 1;
      return result;
    };
  });

  const nextMonth = page.getByRole('button', { name: '下个月', exact: true });
  await nextMonth.click();
  await nextMonth.click();
  await expect.poll(() => page.evaluate(() => (
    window.__monthQueryState.failures === 1 && window.__monthQueryState.successes === 1
  ))).toBe(true);
  await page.waitForTimeout(50);

  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => window.__planningErrors)).toEqual([]);
  expect(await page.locator('#toast').evaluate((element) => element.hidden)).toBe(true);
});

test('总结页可以生成本地模板并复制', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('总结用任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
  await page.getByRole('checkbox', { name: /^完成任务：/ }).first().click();
  await page.getByRole('button', { name: '总结', exact: true }).click();

  await expect(page.locator('#page-title')).toHaveText('总结');
  await expect(page.locator('.review-hero')).toBeVisible();
  await expect(page.locator('.review-score')).toBeVisible();
  await expect(page.locator('.review-metrics')).toBeVisible();
  await expect(page.locator('.review-rhythm')).toBeVisible();
  await expect(page.locator('.rhythm-day')).toHaveCount(7);
  await expect(page.locator('[data-ai-card]')).toBeVisible();
  await expect(page.getByRole('button', { name: '按周', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await page.locator('.review-local > summary').click();
  await page.getByRole('button', { name: '生成本期模板', exact: true }).click();
  const localText = page.locator('[data-local-text]');
  await expect(localText).toContainText('实际完成');
  await expect(localText).toContainText('总结用任务');
  await expect(page.locator('.review-local')).toHaveAttribute('open', '');

  await page.evaluate(() => {
    window.__copiedSummary = '';
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: async (text) => {
          window.__copiedSummary = text;
        },
        readText: async () => {
          throw new Error('不应读取剪贴板');
        },
      },
    });
  });
  await page.getByRole('button', { name: '复制文本', exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.__copiedSummary)).toContain('实际完成');
  await expect.poll(() => page.evaluate(() => window.__copiedSummary)).toContain('总结用任务');
});

test('较慢的旧本地总结请求不会覆盖新月总结', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('总结用任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
  await page.getByRole('checkbox', { name: /^完成任务：/ }).first().click();
  await page.getByRole('button', { name: '总结', exact: true }).click();
  await page.evaluate(async () => {
    const { SummaryService } = await import('../services/summary-service.js');
    const originalWeekly = SummaryService.prototype.weekly;
    const originalMonthly = SummaryService.prototype.monthly;
    SummaryService.prototype.weekly = async function delayedWeekly(anchorDate) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return originalWeekly.call(this, anchorDate);
    };
    SummaryService.prototype.monthly = async function delayedMonthly(anchorDate) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      return originalMonthly.call(this, anchorDate);
    };
  });

  await page.locator('.review-local > summary').click();
  await page.getByRole('button', { name: '生成本期模板', exact: true }).click();
  await page.getByRole('button', { name: '按月', exact: true }).click();
  await page.locator('.review-local > summary').click();
  await page.getByRole('button', { name: '生成本期模板', exact: true }).click();

  const output = page.locator('[data-local-text]');
  await expect(output).toContainText('本月总结');
  await page.waitForTimeout(350);
  await expect(output).toContainText('本月总结');
  await expect(output).not.toContainText('本周总结');
});

test('总结页在 390px 下可键盘生成本地模板且没有横向溢出', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel('记录一个新事项').fill('窄屏总结任务');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
  await page.getByRole('checkbox', { name: /^完成任务：/ }).first().click();
  await page.getByRole('button', { name: '总结', exact: true }).click();

  await page.locator('.review-local > summary').focus();
  await page.keyboard.press('Enter');
  const generate = page.getByRole('button', { name: '生成本期模板', exact: true });
  await generate.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-local-text]')).toContainText('实际完成');

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth + 1);
});

test('总结页在没有记录时给出真实空状态而不是 0%', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByRole('button', { name: '总结', exact: true }).click();

  await expect(page.locator('#history-heading')).toHaveText('这周还没有完成记录');
  await expect(page.locator('.review-score')).toHaveAttribute('aria-label', '完成率暂无计划');
  await expect(page.locator('.review-score')).toContainText('暂无计划');
  await expect(page.getByRole('link', { name: '去记录第一件事', exact: true })).toBeVisible();
  await expect(page.locator('.review-ai')).toContainText('这段时间还没有计划或完成记录');
});

test('总结页支持 R 快捷键、周月切换和深链恢复', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.locator('#page-title').click();
  await page.keyboard.press('r');

  await expect(page.locator('#page-title')).toHaveText('总结');
  await expect(page.getByRole('button', { name: '按周', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('#/history?');

  await page.getByRole('button', { name: '按月', exact: true }).click();
  await expect(page.getByRole('button', { name: '按月', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.heat-grid')).toBeVisible();
  await expect.poll(() => page.evaluate(() => location.hash)).toContain('mode=month');

  await page.reload();
  await expect(page.locator('#page-title')).toHaveText('总结');
  await expect(page.getByRole('button', { name: '按月', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.heat-grid')).toBeVisible();
});

test('快速切换路由时旧周视图不会覆盖当前视图', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.evaluate(async () => {
    const { TaskQueryService } = await import('../services/task-query-service.js');
    const originalWeek = TaskQueryService.prototype.week;
    TaskQueryService.prototype.week = async function delayedWeek(anchorDate) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return originalWeek.call(this, anchorDate);
    };
  });

  await page.getByRole('button', { name: '本周', exact: true }).click();
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(400);

  await expect(page.locator('#page-title')).toHaveText('今日工作');
  await expect(page.locator('#today-tasks-heading')).toBeVisible();
  await expect(page.locator('#week-heading')).toHaveCount(0);
});

test('永不结束的旧周视图不会阻塞最新导航', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.evaluate(async () => {
    const { TaskQueryService } = await import('../services/task-query-service.js');
    TaskQueryService.prototype.week = () => new Promise(() => {});
  });

  await page.getByRole('button', { name: '本周', exact: true }).click();
  await page.getByRole('button', { name: '今天', exact: true }).click();

  await expect(page.locator('#today-tasks-heading')).toBeVisible({ timeout: 3_000 });
  await expect(page.locator('#week-heading')).toHaveCount(0);
});

test('总结页延迟切换不会覆盖最新导航', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.evaluate(async () => {
    const { StatisticsService } = await import('../services/statistics-service.js');
    const originalWeekly = StatisticsService.prototype.weekly;
    StatisticsService.prototype.weekly = async function delayedWeekly(anchorDate) {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return originalWeekly.call(this, anchorDate);
    };
  });

  await page.getByRole('button', { name: '总结', exact: true }).click();
  await expect(page.locator('#history-heading')).toBeVisible();
  await page.getByRole('button', { name: '按月', exact: true }).click();
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(450);

  await expect(page.locator('#page-title')).toHaveText('今日工作');
  await expect(page.locator('#today-tasks-heading')).toBeVisible();
  await expect(page.locator('#history-heading')).toHaveCount(0);
});

test('总结页迟到的普通错误不会形成未处理 rejection', async ({ extension }) => {
  const page = await openDashboard(extension);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.getByRole('button', { name: '总结', exact: true }).click();
  await expect(page.locator('#history-heading')).toBeVisible();
  await page.evaluate(async () => {
    window.__planningErrors = [];
    window.addEventListener('unhandledrejection', (event) => {
      window.__planningErrors.push(event.reason?.message ?? String(event.reason));
    });
    const { StatisticsService } = await import('../services/statistics-service.js');
    StatisticsService.prototype.weekly = async function lateFailure() {
      await new Promise((resolve) => setTimeout(resolve, 300));
      throw new Error('late history failure');
    };
  });

  await page.getByRole('button', { name: '按月', exact: true }).click();
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(450);

  await expect(page.locator('#today-tasks-heading')).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => window.__planningErrors)).toEqual([]);
});

test('延迟搜索返回后不会写入已离开的全部任务视图', async ({ extension }) => {
  const page = await openDashboard(extension);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.evaluate(async () => {
    window.__planningErrors = [];
    window.addEventListener('unhandledrejection', (event) => {
      window.__planningErrors.push(event.reason?.message ?? String(event.reason));
    });
    const { TaskQueryService } = await import('../services/task-query-service.js');
    const originalSearch = TaskQueryService.prototype.search;
    TaskQueryService.prototype.search = async function delayedSearch(filters) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return originalSearch.call(this, filters);
    };
  });

  await page.getByRole('button', { name: '全部任务', exact: true }).click();
  await page.getByLabel('搜索').fill('延迟搜索');
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(400);

  await expect(page.locator('#today-tasks-heading')).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => window.__planningErrors)).toEqual([]);
});

test('全部任务同视图连续搜索时旧结果不覆盖新结果', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.getByLabel('记录一个新事项').fill('请求 a');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();
  await page.getByLabel('记录一个新事项').fill('请求 b');
  await page.locator('#quick-add-date').selectOption('today');
  await page.getByRole('button', { name: '记录', exact: true }).click();

  await page.getByRole('button', { name: '全部任务', exact: true }).click();
  await expect(page.locator('#all-tasks-heading')).toBeVisible();
  await page.evaluate(async () => {
    const { TaskQueryService } = await import('../services/task-query-service.js');
    const originalSearch = TaskQueryService.prototype.search;
    TaskQueryService.prototype.search = async function delayedSearch(filters) {
      const delay = filters.text === 'a' ? 500 : filters.text === 'b' ? 25 : 0;
      await new Promise((resolve) => setTimeout(resolve, delay));
      return originalSearch.call(this, filters);
    };
  });

  const search = page.getByLabel('搜索');
  await search.fill('a');
  await page.waitForTimeout(200);
  await search.fill('b');
  const list = page.locator('#all-tasks-list');
  await expect(list).toContainText('请求 b');
  await expect(list).not.toContainText('请求 a');
  await page.waitForTimeout(600);
  await expect(list).toContainText('请求 b');
  await expect(list).not.toContainText('请求 a');
});

test('全部任务 timer 的迟到普通错误不会形成未处理 rejection', async ({ extension }) => {
  const page = await openDashboard(extension);
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.evaluate(async () => {
    window.__planningErrors = [];
    window.addEventListener('unhandledrejection', (event) => {
      window.__planningErrors.push(event.reason?.message ?? String(event.reason));
    });
    const { TaskQueryService } = await import('../services/task-query-service.js');
    TaskQueryService.prototype.search = async function lateFailure() {
      await new Promise((resolve) => setTimeout(resolve, 250));
      throw new Error('late search failure');
    };
  });

  await page.getByRole('button', { name: '全部任务', exact: true }).click();
  await page.getByLabel('搜索').fill('迟到错误');
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(400);

  await expect(page.locator('#today-tasks-heading')).toBeVisible();
  expect(pageErrors).toEqual([]);
  expect(await page.evaluate(() => window.__planningErrors)).toEqual([]);
});

test('导航后已发起的导出仍然完成下载', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.evaluate(async () => {
    window.__downloads = [];
    HTMLAnchorElement.prototype.click = function recordDownload() {
      if (this.download.length > 0) window.__downloads.push(this.download);
    };
    const { BackupService } = await import('../services/backup-service.js');
    const originalCreateBackup = BackupService.prototype.createBackup;
    BackupService.prototype.createBackup = async function delayedBackup() {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return originalCreateBackup.call(this);
    };
  });

  await page.getByRole('button', { name: '设置', exact: true }).click();
  await expect(page.locator('#data-management-heading')).toBeVisible();
  await page.getByRole('button', { name: '导出 JSON 备份', exact: true }).click();
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(400);

  expect(await page.evaluate(() => window.__downloads)).toHaveLength(1);
  await expect(page.locator('#today-tasks-heading')).toBeVisible();
});

test('导航后完成的分类变更仍刷新当前路由', async ({ extension }) => {
  const page = await openDashboard(extension);
  await page.evaluate(async () => {
    window.__dataRefreshes = 0;
    const { DashboardController } = await import('./dashboard-controller.js');
    const originalRefresh = DashboardController.prototype.refresh;
    DashboardController.prototype.refresh = async function trackedRefresh() {
      window.__dataRefreshes += 1;
      return originalRefresh.call(this);
    };
    const { TaskService } = await import('../services/task-service.js');
    const originalCreateCategory = TaskService.prototype.createCategory;
    TaskService.prototype.createCategory = async function delayedCategory(name) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return originalCreateCategory.call(this, name);
    };
  });

  await page.getByRole('button', { name: '设置', exact: true }).click();
  await page.getByLabel('新分类名称').fill('导航刷新分类');
  await page.getByRole('button', { name: '创建分类', exact: true }).click();
  await page.getByRole('button', { name: '今天', exact: true }).click();
  await page.waitForTimeout(400);

  expect(await page.evaluate(() => window.__dataRefreshes)).toBeGreaterThan(0);
  await expect(page.locator('#today-tasks-heading')).toBeVisible();
});
