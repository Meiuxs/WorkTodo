import { test, expect, openDashboard, openEditorGroup, blockEditorAutosave, releaseEditorAutosave } from './fixtures.js';

async function createTodayTask(dashboard, title) {
  await dashboard.getByLabel('记录一个新事项').fill(title);
  await dashboard.locator('#quick-add-date').selectOption('today');
  await dashboard.getByRole('button', { name: '记录', exact: true }).click();
  await expect(dashboard.getByRole('button', { name: title, exact: true })).toBeVisible();
}

/* 测试库每次都是干净的，零分类时 categoryId 下拉置灰并展示行内空提示，
   要验证分类随选择变化就得先真的建一个分类。 */
async function createList(dashboard, name) {
  await dashboard.getByRole('button', { name: '设置', exact: true }).click();
  await dashboard.locator('#new-category').fill(name);
  await dashboard.getByRole('button', { name: '创建分类' }).click();
  await dashboard.getByRole('button', { name: '今天', exact: true }).click();
  await expect(dashboard.locator('#page-title')).toHaveText('今日工作');
}

test('已有任务显示状态与创建时间，完成后显示完成时间', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '元信息任务');
  await dashboard.getByRole('button', { name: '元信息任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const meta = editor.locator('[data-editor-meta]');
  await expect(meta).toBeVisible();
  await expect(meta).toContainText('待办');
  await expect(meta).toContainText('创建于');
  await dashboard.keyboard.press('Escape');
  await expect(editor).toBeHidden();

  await dashboard.getByRole('checkbox', { name: /^完成任务：元信息任务/ }).click();
  await dashboard.getByRole('button', { name: '已完成', exact: true }).click();
  await dashboard.getByRole('button', { name: '元信息任务', exact: true }).click();
  await expect(meta).toBeVisible();
  await expect(meta).toContainText('已完成');
  await expect(meta).toContainText('完成于');
});

test('新建任务先显示基本信息和整理入口，低频字段默认收起', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByLabel('记录一个新事项').fill('首屏任务');
  await dashboard.getByRole('button', { name: '补充详情' }).click();

  const editor = dashboard.locator('#task-editor');
  await expect(editor.getByLabel('任务名称')).toHaveValue('首屏任务');
  await expect(editor.locator('[data-editor-meta]')).toBeHidden();
  await expect(editor.getByLabel('计划日期')).toBeVisible();
  await expect(editor.getByLabel('优先级')).toBeVisible();

  await expect(editor.getByLabel('描述')).toBeVisible();
  await expect(editor.getByRole('heading', { name: '整理' })).toBeVisible();
  await expect(editor.getByRole('heading', { name: '更多选项' })).toBeVisible();
  await expect(editor.locator('.editor-section--advanced .editor-section__heading p')).toHaveCount(0);
  await expect(editor.getByText('开始与截止时间')).toBeVisible();
  await expect(editor.getByLabel('开始时间')).toBeHidden();
  await expect(editor.getByLabel('截止时间')).toBeHidden();
  await expect(editor.getByLabel('分类')).toBeVisible();
  await expect(editor.getByLabel('分类')).toHaveValue('');
  await expect(editor.getByRole('link', { name: '在设置中管理' })).toHaveAttribute('href', './index.html#/settings?section=categories');
  await expect(editor.locator('[data-editor-group="category"] select[name="categoryId"]')).toBeVisible();
  await expect(editor.locator('[data-editor-group="tags"] [data-toggle-tags]')).toBeVisible();

  // 只有低频复杂区默认收起。
  await expect(editor.locator('.editor-group[open]')).toHaveCount(0);
  await expect(editor.locator('[data-editor-group="recurring"]')).toBeVisible();
  await expect(editor.locator('[data-editor-group="resources"]')).toBeHidden();
  await expect(editor.locator('[data-editor-group="subtasks"]')).toBeHidden();
  await expect(editor.locator('[data-editor-group="more"]')).toHaveCount(0);
});

test('任务详情直达分类设置，保留草稿并即时载入新分类', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByLabel('记录一个新事项').fill('保留中的任务草稿');
  await dashboard.getByRole('button', { name: '补充详情' }).click();

  const editor = dashboard.locator('#task-editor');
  const settingsPromise = dashboard.waitForEvent('popup');
  await editor.getByRole('link', { name: '在设置中管理' }).click();
  const settings = await settingsPromise;
  await expect(settings).toHaveURL(/#\/settings\?section=categories$/);
  await expect(settings.getByRole('heading', { name: '分类', exact: true })).toBeVisible();
  await settings.getByLabel('新分类名称').fill('项目');
  await settings.getByRole('button', { name: '创建分类' }).click();
  await expect(settings.locator('.category-row__name', { hasText: '项目' })).toBeVisible();

  await dashboard.bringToFront();
  const category = editor.getByLabel('分类');

  // 零分类时下拉是置灰的：聚焦刷新对禁用控件不成立，
  // 回到工作台先取消关闭抽屉（快速输入框里的草稿仍在），再去设置建分类。
  await editor.getByRole('button', { name: '取消' }).click();
  await expect(editor).toBeHidden();
  await createList(dashboard, '项目');
  await dashboard.getByRole('button', { name: '补充详情' }).click();
  await expect(category.locator('option', { hasText: '项目' }).first()).toBeAttached();
  await category.selectOption({ label: '项目' });
  await expect(editor.getByLabel('任务名称')).toHaveValue('保留中的任务草稿');
});

test('零分类时下拉置灰并给出空提示，创建分类后重新打开抽屉恢复可选且占位项可清除分类', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.getByLabel('记录一个新事项').fill('零分类任务');
  await dashboard.getByRole('button', { name: '补充详情' }).click();

  const editor = dashboard.locator('#task-editor');
  const category = editor.getByLabel('分类');

  // 一个分类都没有时，不该弹出只有占位项的"没有选项的选项列表"。
  await expect(category).toBeDisabled();
  await expect(category.locator('option')).toHaveCount(1);
  await expect(editor.locator('[data-category-empty-hint]')).toBeVisible();

  // 置灰的下拉不响应聚焦：先关闭抽屉（未填标题不触发放弃确认），再去设置建分类；
  // 零分类任务只停留在快速输入框里，用"补充详情"重新打开抽屉即可看到刷新后的下拉。
  await editor.getByRole('button', { name: '取消' }).click();
  await expect(editor).toBeHidden();
  await createList(dashboard, '项目');
  await dashboard.getByRole('button', { name: '补充详情' }).click();
  await expect(category).toBeEnabled();
  await expect(editor.locator('[data-category-empty-hint]')).toBeHidden();

  // 有真实分类后，占位项重新出现，承担"清除分类"的能力。
  await expect(category.locator('option').first()).toHaveText('未设置分类');
  await category.selectOption({ label: '项目' });
  await expect(category).toHaveValue(/.+/);
  await category.selectOption('');
  await expect(category).toHaveValue('');
});

test('已有任务详情分层清楚，资料、子任务和时间仍保持低频折叠', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '已有任务');
  await dashboard.getByRole('button', { name: '已有任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  await expect(editor.getByLabel('任务名称')).toHaveValue('已有任务');
  await expect(editor.getByLabel('描述')).toBeVisible();
  await expect(editor.getByText('开始与截止时间')).toBeVisible();
  await expect(editor.getByLabel('开始时间')).toBeHidden();
  await expect(editor.getByLabel('截止时间')).toBeHidden();
  await expect(editor.locator('[data-editor-group="category"] select[name="categoryId"]')).toBeVisible();
  await expect(editor.locator('[data-editor-group="tags"] [data-toggle-tags]')).toBeVisible();
  await expect(editor.locator('.editor-group[open]')).toHaveCount(0);
  await expect(editor.locator('[data-editor-group]:not([hidden])')).toHaveCount(5);
  await expect(editor.locator('[data-editor-group="resources"]')).toBeVisible();
  await expect(editor.locator('[data-editor-group="subtasks"]')).toBeVisible();
  await expect(editor.locator('[data-editor-group="recurring"]')).toBeHidden();
  await expect(editor.locator('[data-editor-group="more"]')).toHaveCount(0);
});

test('标签入口可键盘展开，展开后内部控件可聚焦', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '键盘任务');
  await dashboard.getByRole('button', { name: '键盘任务', exact: true }).click();

  const group = dashboard.locator('#task-editor [data-editor-group="tags"]');
  const toggle = group.locator('[data-toggle-tags]');
  await toggle.focus();
  await dashboard.keyboard.press('Enter');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await expect(group.locator('[data-tag-panel]')).toBeVisible();
  await group.getByLabel('新标签').focus();
  await expect(group.getByLabel('新标签')).toBeFocused();

  // Enter 与 Space 都要能开关标签选择区。
  await toggle.focus();
  await dashboard.keyboard.press('Space');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('首屏优先展示标题、描述和计划字段', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '首屏高度任务');
  await dashboard.getByRole('button', { name: '首屏高度任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  await expect(editor.getByLabel('任务名称')).toBeVisible();
  await expect(editor.getByLabel('描述')).toBeVisible();
  await expect(editor.getByLabel('计划日期')).toBeVisible();
  await expect(editor.getByLabel('优先级')).toBeVisible();
});

test('任务抽屉的计划控件使用统一网格与间距', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '控件统一任务');
  await dashboard.getByRole('button', { name: '控件统一任务', exact: true }).click();

  const styles = await dashboard.locator('#task-editor').evaluate((node) => {
    const grid = node.querySelector('.field-grid');
    const controls = [...grid.querySelectorAll('input, select')];
    return {
      display: getComputedStyle(grid).display,
      columnCount: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      gap: getComputedStyle(grid).columnGap,
      heights: controls.map((control) => Math.round(control.getBoundingClientRect().height)),
    };
  });

  expect(styles.display).toBe('grid');
  expect(styles.columnCount).toBe(2);
  expect(styles.gap).toBe('16px');
  expect(new Set(styles.heights).size).toBe(1);
});

test('关闭抽屉后重新打开，次级区仍全部收起', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '收起状态任务');
  await dashboard.getByRole('button', { name: '收起状态任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const group = await openEditorGroup(dashboard, 'tags');
  await expect(group.locator('[data-tag-panel]')).toBeVisible();

  await editor.getByRole('button', { name: '关闭', exact: true }).click();
  await expect(editor).toBeHidden();

  await dashboard.getByRole('button', { name: '收起状态任务', exact: true }).click();
  await expect(editor).toBeVisible();
  await expect(editor.locator('.editor-group[open]')).toHaveCount(0);
  await expect(editor.locator('[data-tag-panel]')).toBeHidden();
});

test('分区标题已删除且只保留一套折叠词汇', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '词汇任务');
  await dashboard.getByRole('button', { name: '词汇任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  await expect(editor.locator('.drawer-section-label')).toHaveCount(0);
  await expect(editor.locator('.editor-more')).toHaveCount(0);
  await expect(editor.locator('[data-editor-group]:not([hidden])')).toHaveCount(5);
  await expect(editor.locator('[data-editor-group="more"]')).toHaveCount(0);
});

test('入口行摘要随编辑实时更新', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '摘要任务');
  await dashboard.getByRole('button', { name: '摘要任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const value = (name) => editor.locator(`[data-group-value="${name}"]`);

  await expect(value('tags')).toHaveText('未添加');
  await expect(value('time')).toHaveText('未设置');
  await expect(value('resources')).toHaveText('无');
  await expect(value('subtasks')).toHaveText('无');

  const timeGroup = await openEditorGroup(dashboard, 'time');
  await timeGroup.getByLabel('开始时间').fill('09:00');
  await timeGroup.getByLabel('截止时间').fill('11:00');
  await expect(value('time')).toHaveText('09:00 – 11:00');

  // 子任务：先展开再添加，摘要变成 0/1 完成。
  const subtaskGroup = await openEditorGroup(dashboard, 'subtasks');
  await subtaskGroup.getByLabel('添加子任务').fill('摘要子任务');
  await subtaskGroup.getByRole('button', { name: '添加子任务', exact: true }).click();
  await expect(value('subtasks')).toHaveText('0/1 完成');

  // 描述常驻展示，不再需要先展开“更多信息”。
  await editor.getByLabel('描述').fill('一段描述');
  await expect(editor.getByLabel('描述')).toHaveValue('一段描述');
});

test('切换分类与勾选标签后摘要立即更新', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createList(dashboard, '工作');
  await createTodayTask(dashboard, '分类摘要任务');
  await dashboard.getByRole('button', { name: '分类摘要任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const categoryGroup = dashboard.locator('#task-editor [data-editor-group="category"]');
  await categoryGroup.getByLabel('分类').selectOption({ label: '工作' });
  await expect(categoryGroup.getByLabel('分类')).toHaveValue(/.+/);

  const tagGroup = await openEditorGroup(dashboard, 'tags');
  await tagGroup.getByLabel('新标签').fill('摘要标签');
  await tagGroup.getByRole('button', { name: '创建标签' }).click();
  await tagGroup.getByRole('checkbox', { name: '摘要标签' }).check();
  await expect(editor.locator('[data-group-value="tags"]')).toHaveText('1 个');
});

test('星标开关切换字形与可访问名，并能被键盘操作', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '星标任务');
  await dashboard.getByRole('button', { name: '星标任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const toggle = editor.locator('[data-star-toggle]');
  const checkbox = toggle.locator('input[name="starred"]');

  // 形状变化不能是唯一的信息来源：可访问名必须跟着状态走。
  // 用 exact 匹配，否则"已标记为星标，点击取消"也会被当成匹配。
  await expect(editor.getByRole('checkbox', { name: '标记为星标', exact: true })).toBeVisible();
  await expect(toggle.locator('[data-star-glyph]')).toHaveText('☆');

  await checkbox.focus();
  await dashboard.keyboard.press('Space');
  await expect(checkbox).toBeChecked();
  await expect(editor.getByRole('checkbox', { name: '已标记为星标，点击取消', exact: true })).toBeVisible();
  await expect(toggle.locator('[data-star-glyph]')).toHaveText('★');

  await expect(editor.locator('[data-editor-save-state]')).toHaveText('已保存', { timeout: 3000 });
  await dashboard.keyboard.press('Escape');
  await dashboard.getByRole('button', { name: '星标任务', exact: true }).click();
  await expect(editor.locator('input[name="starred"]')).toBeChecked();
  await expect(editor.locator('[data-star-glyph]')).toHaveText('★');
});

test('并发冲突时冲突面板可见且焦点落在载入最新版本', async ({ isolatedExtension: extension }) => {
  const first = await openDashboard(extension);
  await createTodayTask(first, '冲突焦点任务');
  const second = await openDashboard(extension);
  const secondTitle = second.getByRole('button', { name: '冲突焦点任务', exact: true });
  await expect(secondTitle).toBeVisible();

  await secondTitle.click();
  const dialog = second.locator('#task-editor');
  await blockEditorAutosave(second);
  await dialog.getByLabel('任务名称').fill('本地修改');
  await first.getByRole('checkbox', { name: '完成任务' }).first().click();
  // Toast 在服务 resolve 后显示，作为"完成已提交到 IndexedDB"的同步点。
  // 否则 releaseEditorAutosave 可能先释放被阻塞的保存，冲突面板不会出现。
  await expect(first.getByText('已完成任务')).toBeVisible();
  await releaseEditorAutosave(second);

  const reload = dialog.getByRole('button', { name: '载入最新版本' });
  await expect(reload).toBeFocused();
  // 面板在抽屉底部，必须真的落在视口内——用户看不到出口就等于没有出口。
  const inViewport = await reload.evaluate((node) => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= window.innerHeight;
  });
  expect(inViewport).toBe(true);
});

test('深色主题下入口行细线可见且摘要用弱化色', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '深色抽屉任务');
  // initialize() 会调用 applyTheme 覆写 data-theme，等初始化完成再切换。
  await expect(dashboard.locator('.app')).toBeVisible();
  await dashboard.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));
  await dashboard.getByRole('button', { name: '深色抽屉任务', exact: true }).click();

  const style = await dashboard.evaluate(() => ({
    border: getComputedStyle(document.querySelector('#task-editor .editor-group')).borderBottomColor,
    value: getComputedStyle(document.querySelector('#task-editor [data-group-value="tags"]')).color,
  }));
  expect(style.border).toBe('rgb(49, 80, 75)');    // --line 深色 #31504b
  expect(style.value).toBe('rgb(165, 184, 179)');  // --muted 深色 #a5b8b3
});

test('超长任务标题不会把入口行挤出首屏', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  // 200 字的标题是字段上限，也是头部最容易失控的输入。
  const longTitle = '这是一个很长的任务标题'.repeat(12);
  await createTodayTask(dashboard, longTitle);
  await dashboard.getByRole('button', { name: longTitle, exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const measured = await editor.evaluate((node) => {
    const heading = node.querySelector('[data-editor-title]').getBoundingClientRect();
    const body = node.querySelector('.drawer-body');
    return {
      headingLines: Math.round(heading.height / 26),
      headingHeight: Math.round(heading.height),
      scrollHeight: body.scrollHeight,
      clientHeight: body.clientHeight,
    };
  });

  // 头部只承担"我在改哪条任务"，全文在名称输入框里，所以最多两行。
  expect(measured.headingLines).toBeLessThanOrEqual(2);
  expect(measured.headingHeight).toBeLessThan(120);
  await expect(editor.getByLabel('描述')).toBeVisible();
});

test('次级区的空提示与主操作共用同一左边界，且说明排在动作之前', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await createTodayTask(dashboard, '对齐任务');
  await dashboard.getByRole('button', { name: '对齐任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  for (const group of ['tags', 'resources', 'subtasks']) {
    await openEditorGroup(dashboard, group);
  }

  const measured = await editor.evaluate((node) => {
    const box = (selector) => {
      const rect = node.querySelector(selector).getBoundingClientRect();
      return { left: Math.round(rect.left), width: Math.round(rect.width) };
    };
    const emptyBeforeAction = (group, action) => {
      const empty = node.querySelector(`[data-editor-group="${group}"] .empty`);
      const target = node.querySelector(action);
      return (empty.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    };
    return {
      contentLeft: box('input[name="title"]').left,
      contentWidth: box('.editor-groups').width,
      tagEmpty: box('[data-editor-group="tags"] .empty'),
      tagInput: box('#new-tag'),
      resourceEmpty: box('[data-editor-group="resources"] .empty'),
      resourceButton: box('[data-resource-add]'),
      subtaskEmpty: box('[data-editor-group="subtasks"] .empty'),
      subtaskInput: box('#subtask-title'),
      order: [
        emptyBeforeAction('tags', '#new-tag'),
        emptyBeforeAction('resources', '[data-resource-add]'),
        emptyBeforeAction('subtasks', '#subtask-title'),
      ],
    };
  });

  // 三处主操作与抽屉里其他控件同一个左边界：不再有"新标签"把输入框右移一格。
  expect(measured.tagInput.left).toBe(measured.contentLeft);
  expect(measured.resourceButton.left).toBe(measured.contentLeft);
  expect(measured.subtaskInput.left).toBe(measured.contentLeft);

  // 顺序一致：说明在前、动作在后。
  expect(measured.order).toEqual([true, true, true]);

  // 空提示通栏：三条分隔线一样长，标签区不再短一截。
  expect(measured.tagEmpty.width).toBe(measured.contentWidth);
  expect(measured.resourceEmpty.width).toBe(measured.contentWidth);
  expect(measured.subtaskEmpty.width).toBe(measured.contentWidth);
});

test('390px 下抽屉首屏与展开后的入口行都不横向溢出', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.setViewportSize({ width: 390, height: 844 });
  await createTodayTask(dashboard, '窄屏抽屉任务');
  await dashboard.getByRole('button', { name: '窄屏抽屉任务', exact: true }).click();

  const editor = dashboard.locator('#task-editor');
  const measure = () => editor.evaluate((node) => {
    const drawerBody = node.querySelector('.drawer-body');
    return { scrollWidth: drawerBody.scrollWidth, clientWidth: drawerBody.clientWidth };
  });

  const collapsed = await measure();
  expect(collapsed.scrollWidth).toBeLessThanOrEqual(collapsed.clientWidth + 1);

  await editor.getByLabel('描述').fill('X'.repeat(200));
  const expanded = await measure();
  expect(expanded.scrollWidth).toBeLessThanOrEqual(expanded.clientWidth + 1);
});
