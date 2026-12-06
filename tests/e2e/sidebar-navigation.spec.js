import { test, expect, openDashboard } from './fixtures.js';

test('设置入口位于工作台导航地标内且吸底', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  // 窗口要够高，否则侧栏本来就要滚动，量不出“设置被推到底部”这件事。
  await dashboard.setViewportSize({ width: 1280, height: 1000 });

  const nav = dashboard.getByRole('navigation', { name: '工作台导航' });
  const settings = nav.getByRole('button', { name: '设置', exact: true });
  await expect(settings).toBeVisible();

  const metrics = await dashboard.evaluate(() => {
    const sidebar = document.querySelector('.sidebar');
    const box = sidebar.getBoundingClientRect();
    const last = document.querySelector('[data-route="history"]').getBoundingClientRect();
    const entry = document.querySelector('[data-route="settings"]').getBoundingClientRect();
    return {
      gapToBottom: box.bottom - entry.bottom,
      paddingBottom: parseFloat(getComputedStyle(sidebar).paddingBottom),
      belowHistory: entry.top - last.bottom,
    };
  });
  // 设置被推到侧栏内边距处，而不是紧跟在最后一条后面。
  expect(metrics.gapToBottom).toBeGreaterThanOrEqual(0);
  expect(metrics.gapToBottom).toBeLessThanOrEqual(metrics.paddingBottom + 8);
  expect(metrics.belowHistory).toBeGreaterThan(0);
});

test('品牌、分组标签与条目图标落在同一条内容列，文字落在同一条文字列', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.setViewportSize({ width: 1280, height: 1000 });
  await expect(dashboard.locator('.app')).toBeVisible();

  const lefts = await dashboard.evaluate(() => {
    // 量文字内容而不是元素盒：span 是伸展的，盒子左缘不等于字形起点。
    const textLeft = (element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().left;
    };
    return {
      brandMark: document.querySelector('.brand-mark').getBoundingClientRect().left,
      brandText: textLeft(document.querySelector('.brand')),
      label: textLeft(document.querySelector('.nav__label')),
      icon: document.querySelector('[data-route="tomorrow"] .nav__icon').getBoundingClientRect().left,
      text: textLeft(document.querySelector('[data-route="tomorrow"] .nav__text')),
    };
  });

  expect(Math.abs(lefts.brandText - lefts.text)).toBeLessThanOrEqual(1);
  expect(Math.abs(lefts.label - lefts.icon)).toBeLessThanOrEqual(1);
  expect(Math.abs(lefts.brandMark - lefts.icon)).toBeLessThanOrEqual(1);
  // 20px 图标 + 8px 间距。
  expect(Math.abs((lefts.text - lefts.icon) - 28)).toBeLessThanOrEqual(1);
});

test('所有导航条目的图标都是装饰，不进入可访问名称', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await expect(dashboard.locator('.app')).toBeVisible();

  const icons = await dashboard.evaluate(() => Array.from(document.querySelectorAll('[data-route]')).map((button) => {
    const icon = button.querySelector('.nav__icon');
    const href = icon?.querySelector('use')?.getAttribute('href');
    return {
      route: button.dataset.route,
      hasIcon: Boolean(icon),
      ariaHidden: icon?.getAttribute('aria-hidden'),
      focusable: icon?.getAttribute('focusable'),
      width: icon?.getBoundingClientRect().width,
      useHref: href,
      symbolExists: Boolean(href && document.querySelector(href)),
    };
  }));

  expect(icons).toHaveLength(11);
  for (const icon of icons) {
    expect(icon.hasIcon, `${icon.route} 缺少图标`).toBe(true);
    expect(icon.ariaHidden, `${icon.route} 图标未隐藏`).toBe('true');
    expect(icon.focusable, `${icon.route} 图标可聚焦`).toBe('false');
    expect(icon.width, `${icon.route} 图标宽度`).toBe(20);
    expect(icon.useHref, `${icon.route} 图标引用`).toMatch(/^#icon-/);
    expect(icon.symbolExists, `${icon.route} 图标 symbol 不存在`).toBe(true);
  }

  // 图标不改变按钮名称：每个条目仍能按可见文字精确命中。
  for (const label of ['今天', '收集箱', '明天', '资料收集箱', '工作记录', '设置']) {
    await expect(dashboard.getByRole('button', { name: label, exact: true })).toBeVisible();
  }
});

test('主行动区收拢今天与收集箱，并用一条细线与查阅区分隔', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await expect(dashboard.locator('.app')).toBeVisible();

  const primary = await dashboard.evaluate(() => {
    const group = document.querySelector('.nav__group--primary');
    return {
      routes: Array.from(group.querySelectorAll('[data-route]')).map((button) => button.dataset.route),
      borderBottomWidth: getComputedStyle(group).borderBottomWidth,
      borderBottomStyle: getComputedStyle(group).borderBottomStyle,
      inboxBadge: Boolean(group.querySelector('[data-nav-badge="inbox"]')),
    };
  });

  expect(primary.routes).toEqual(['today', 'inbox']);
  expect(primary.borderBottomWidth).toBe('1px');
  expect(primary.borderBottomStyle).toBe('solid');
  expect(primary.inboxBadge).toBe(true);
});

test('矮窗口下导航自身可滚动且设置入口仍能到达并可聚焦', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.setViewportSize({ width: 1280, height: 560 });

  const nav = dashboard.getByRole('navigation', { name: '工作台导航' });
  const settings = nav.getByRole('button', { name: '设置', exact: true });

  const overflowY = await dashboard.evaluate(() => getComputedStyle(document.querySelector('.nav')).overflowY);
  expect(overflowY).toBe('auto');

  await settings.scrollIntoViewIfNeeded();
  await expect(settings).toBeVisible();
  await settings.focus();
  await expect(settings).toBeFocused();
});

test('设置入口用分隔线和弱化色表达次级，且不占用分组标签', async ({ extension }) => {
  const dashboard = await openDashboard(extension);

  await expect(dashboard.locator('.nav__footer .nav__label')).toHaveCount(0);

  const style = await dashboard.evaluate(() => {
    const footer = getComputedStyle(document.querySelector('.nav__footer'));
    const button = getComputedStyle(document.querySelector('[data-route="settings"]'));
    return {
      borderTopWidth: footer.borderTopWidth,
      borderTopStyle: footer.borderTopStyle,
      borderTopColor: footer.borderTopColor,
      color: button.color,
      minHeight: button.minHeight,
      fontSize: button.fontSize,
      fontWeight: button.fontWeight,
    };
  });

  expect(style.borderTopWidth).toBe('1px');
  expect(style.borderTopStyle).toBe('solid');
  expect(style.borderTopColor).toBe('rgb(207, 222, 216)'); // --line 浅色 #cfded8
  expect(style.color).toBe('rgb(89, 106, 103)');           // --muted 浅色 #596a67
  // 层级差只由颜色承担：尺寸与普通条目一致。
  expect(style.minHeight).toBe('44px');
  expect(style.fontSize).toBe('14px');
  expect(style.fontWeight).toBe('400');
});

test('设置入口悬停回到主文字色、被选中时回到动作色', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  const settings = dashboard.getByRole('button', { name: '设置', exact: true });

  await settings.hover();
  await expect.poll(() => settings.evaluate((node) => getComputedStyle(node).color))
    .toBe('rgb(24, 51, 49)'); // --ink 浅色 #183331

  await settings.click();
  await expect(dashboard.locator('#page-title')).toHaveText('设置');

  // base.css:89-102 给所有 button 挂了 120ms 的 color / border-color 过渡，
  // 点击后立刻读计算样式会读到 --ink→--teal 的中间帧，必须等到过渡结束。
  await expect.poll(() => settings.evaluate((node) => {
    const style = getComputedStyle(node);
    return `${style.color} ${style.borderLeftColor} ${style.fontWeight}`;
  })).toBe('rgb(39, 107, 108) rgb(39, 107, 108) 700'); // --teal 浅色 #276b6c
});

test('深色主题下侧栏分隔线仍与画布背景可区分', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  // initialize() 会调用 applyTheme 覆写 data-theme，必须等它跑完再手动切换，
  // 否则会被重置回浅色；.app 由 hidden 变为可见正是初始化完成的信号。
  await expect(dashboard.locator('.app')).toBeVisible();
  await dashboard.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'));

  const style = await dashboard.evaluate(() => ({
    border: getComputedStyle(document.querySelector('.nav__footer')).borderTopColor,
    canvas: getComputedStyle(document.querySelector('.sidebar')).backgroundColor,
    primaryIcon: getComputedStyle(document.querySelector('[data-route="today"] .nav__icon')).color,
  }));

  expect(style.border).toBe('rgb(49, 80, 75)');  // --line 深色 #31504b
  expect(style.canvas).toBe('rgb(16, 32, 31)');  // --canvas 深色 #10201f
  expect(style.border).not.toBe(style.canvas);
  // 图标靠 currentColor 适配深色主题，主行动区使用深色 --teal。
  expect(style.primaryIcon).toBe('rgb(99, 195, 183)'); // --teal 深色 #63c3b7
});

test('设置条目与普通导航项共用同一组基础样式', async ({ extension }) => {
  const dashboard = await openDashboard(extension);

  const read = (route) => dashboard.evaluate((selector) => {
    const style = getComputedStyle(document.querySelector(selector));
    return {
      minHeight: style.minHeight,
      fontSize: style.fontSize,
      fontWeight: style.fontWeight,
      borderRadius: style.borderRadius,
      paddingLeft: style.paddingLeft,
      paddingRight: style.paddingRight,
      borderLeftWidth: style.borderLeftWidth,
    };
  }, `[data-route="${route}"]`);

  // 颜色与上边框是刻意保留的差异，所以这里只比对几何与排版。
  expect(await read('settings')).toEqual(await read('history'));
});

test('390px 下侧栏排布、选中态与分隔线保持不变', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.setViewportSize({ width: 390, height: 844 });

  const nav = await dashboard.evaluate(() => {
    const navStyle = getComputedStyle(document.querySelector('.nav'));
    return {
      direction: navStyle.flexDirection,
      wrap: navStyle.flexWrap,
      groupBasis: getComputedStyle(document.querySelector('.nav__group')).flexBasis,
      sidebarPosition: getComputedStyle(document.querySelector('.sidebar')).position,
      labelDisplay: getComputedStyle(document.querySelector('.nav__label')).display,
      footerBorder: getComputedStyle(document.querySelector('.nav__footer')).borderTopWidth,
    };
  });
  expect(nav.direction).toBe('row');
  expect(nav.wrap).toBe('wrap');
  expect(nav.groupBasis).toBe('100%');
  expect(nav.sidebarPosition).toBe('static');
  expect(nav.labelDisplay).toBe('none');
  expect(nav.footerBorder).toBe('1px');

  // 窄屏选中标记从左侧竖条换成下边框。
  await dashboard.getByRole('button', { name: '明天', exact: true }).click();
  // button 有 120ms 的 border-color 过渡，下边框是从 transparent 过渡来的，
  // 直接读会拿到 rgba 半透明中间帧，必须等到过渡结束。
  await expect.poll(() => dashboard.evaluate(() => {
    const style = getComputedStyle(document.querySelector('[data-route="tomorrow"]'));
    return `${style.borderBottomColor} ${style.borderLeftWidth}`;
  })).toBe('rgb(39, 107, 108) 0px');
});

test('390px 下导航条目全部可见且没有横向溢出', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.setViewportSize({ width: 390, height: 844 });

  const labels = ['今天', '明天', '本周', '月历', '收集箱', '资料收集箱', '全部任务', '已完成', '回收站', '工作记录', '设置'];
  for (const label of labels) {
    await expect(dashboard.getByRole('button', { name: label, exact: true })).toBeVisible();
  }

  await dashboard.getByLabel('记录一个新事项').fill('窄屏侧栏任务');
  await dashboard.locator('#quick-add-date').selectOption('today');
  await dashboard.getByRole('button', { name: '记录', exact: true }).click();
  await expect(dashboard.getByRole('button', { name: '窄屏侧栏任务', exact: true })).toBeVisible();

  const layout = await dashboard.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
    contentPaddingBottom: getComputedStyle(document.querySelector('.content')).paddingBottom,
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
  // A 段那个 140px 底部内边距早已被 B 段覆盖，取两者中生效的值。
  expect(layout.contentPaddingBottom).toBe('24px');
});

test('200% 缩放的等效视口下侧栏不产生横向溢出', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  // 浏览器缩放按比例缩小 CSS 视口：1280px 宽的窗口放大到 200% 时，布局视口就是
  // 640px，媒体查询同样按 640px 匹配。Playwright 无法设置真实的浏览器缩放，
  // 所以用等效视口验证同一件事；不对 <html> 施加 CSS zoom，因为那会改变
  // scrollWidth / clientWidth 的语义，写出来的断言容易假阳性。
  await dashboard.setViewportSize({ width: 640, height: 400 });
  await expect(dashboard.locator('.app')).toBeVisible();
  await expect(dashboard.getByRole('button', { name: '设置', exact: true })).toBeVisible();

  const layout = await dashboard.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(layout.scrollWidth).toBeLessThanOrEqual(layout.clientWidth + 1);
});

test('390px 下导航容器不裁切内容，且设置入口与分隔线占满整行', async ({ extension }) => {
  const dashboard = await openDashboard(extension);
  await dashboard.setViewportSize({ width: 390, height: 844 });
  await expect(dashboard.locator('.app')).toBeVisible();

  const measured = await dashboard.evaluate(() => {
    const nav = document.querySelector('.nav');
    const footer = document.querySelector('.nav__footer');
    const sidebar = document.querySelector('.sidebar');
    const sidebarStyle = getComputedStyle(sidebar);
    return {
      navWidth: nav.getBoundingClientRect().width,
      navClientWidth: nav.clientWidth,
      navScrollWidth: nav.scrollWidth,
      navScrollHeight: nav.scrollHeight,
      navClientHeight: nav.clientHeight,
      footerWidth: footer.getBoundingClientRect().width,
      // 侧栏内容宽：.nav 是它的拉伸子项，两者相等才说明没有预留滚动条槽。
      sidebarContentWidth: sidebar.clientWidth
        - parseFloat(sidebarStyle.paddingLeft) - parseFloat(sidebarStyle.paddingRight),
    };
  });

  // 容器级裁切检查：toBeVisible() 不考虑祖先 overflow，只看文档级溢出会漏掉
  // 「.nav 自己把条目裁掉」这种失效。
  expect(measured.navScrollWidth).toBeLessThanOrEqual(measured.navClientWidth + 1);
  expect(measured.navScrollHeight).toBeLessThanOrEqual(measured.navClientHeight + 1);
  expect(Math.abs(measured.navWidth - measured.sidebarContentWidth)).toBeLessThanOrEqual(1);
  // clientWidth 与边框盒宽度一致：说明窄屏回落到 base 的 overflow-y: auto 之后
  // 并没有为滚动条预留槽位，删除 A 段的 overflow: visible 确实是行为中性的。
  expect(Math.abs(measured.navWidth - measured.navClientWidth)).toBeLessThanOrEqual(1);

  // 设置入口与它的分隔线占满整行，与改动前的窄屏观感一致。
  expect(Math.abs(measured.footerWidth - measured.navClientWidth)).toBeLessThanOrEqual(1);
});
