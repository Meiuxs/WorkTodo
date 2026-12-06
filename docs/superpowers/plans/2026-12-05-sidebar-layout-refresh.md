# 侧栏排版重构（两列网格 + 三段结构）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 把 Dashboard 侧栏从“三条左基准线的平铺清单”改成“两列网格 + 主行动/查阅/设置三段结构”，提升可扫描性与层级，同时保留全部现有路由、角标和键盘行为。

**Architecture:** 只改 `src/dashboard/index.html` 的侧栏标记、`src/dashboard/index.css` 的侧栏样式和对应 E2E/规范文档；路由、角标、快捷键逻辑不动。导航项使用内联 SVG sprite 图标，统一 20px、1.5px 线宽、`currentColor`；品牌、分组标签、图标共用 28px 内容列（相对侧栏 16px 内边距），文字位于 56px 列。

**Tech Stack:** Manifest V3 扩展、原生 HTML/CSS/JS、Playwright E2E、Node 内置测试。

**Spec:** `docs/superpowers/designs/2026-09-17-worktodo-ui-design.md` §4.11（本计划同时更新该节）

## Global Constraints

- 目标 Chromium 110+、统信 UOS、ARM64；不引入网络、CDN、Node 运行时依赖或图标字体。
- 导航条目触控高度保持 44px，字号保持 `--fs-nav-item`（14px），分组标签保持 `--fs-nav-label`（12px）。
- 只使用 `src/styles/tokens.css` 里的颜色与间距 token；不新增颜色字面量。
- 图标为装饰：`aria-hidden="true"`、`focusable="false"`，不进入按钮可访问名称。
- 设置入口必须仍在 `<nav aria-label="工作台导航">` 地标内。
- 390px 宽度不得出现横向溢出；矮视口下导航可滚动且所有条目可达。
- 现有可见文字标签保持不变：今天、明天、本周、月历、收集箱、资料收集箱、全部任务、已完成、回收站、工作记录、设置。

## Review Focus

- **矮视口（1280×560）**：设置吸底后不能把导航内容挤出可达范围；`.nav` 仍可滚动，设置仍能聚焦。
- **390px 窄屏**：图标加入后每个条目的最小宽度变大，三列网格不能把“资料收集箱”挤出容器或产生横向滚动。
- **深色主题**：图标必须继承 `currentColor`，在 `--canvas` 深色底上仍可辨认，不能写死浅色。
- **读屏**：图标与角标都不得改变按钮可访问名称；“今天”仍需通过 `aria-describedby` 播报逾期数。
- **键盘焦点**：吸底后的设置按钮与普通条目共用同一焦点样式，不能因结构变化失去可见焦点环。

---

### Task 1: 侧栏标记结构：图标 sprite、主行动区、分组重排

**Files:**
- Modify: `src/dashboard/index.html:11-50`（body 开头与侧栏导航）

**Interfaces:**
- Consumes: 现有 `data-route`、`data-nav-badge`、`data-nav-badge-desc`、`aria-describedby` 契约。
- Produces:
  - SVG symbol id：`icon-today`、`icon-inbox`、`icon-tomorrow`、`icon-week`、`icon-month`、`icon-all`、`icon-resources`、`icon-completed`、`icon-trash`、`icon-history`、`icon-settings`
  - CSS 类：`.icon-sprite`、`.nav__icon`、`.nav__text`、`.nav__group--primary`
  - 主行动区顺序：今天 → 收集箱；计划组：明天/本周/月历；任务组：全部任务/资料收集箱/已完成/回收站；回顾组：工作记录；底部：设置。

- [x] **Step 1: 在 `<body>` 开头加入隐藏 SVG sprite**

在 `<body>` 后、skip-link 前插入：

```html
<svg class="icon-sprite" aria-hidden="true" focusable="false" width="0" height="0">
  <defs>
    <symbol id="icon-today" viewBox="0 0 20 20">…</symbol>
    …
  </defs>
</svg>
```

所有 symbol 只包含几何路径，不写 `style` 属性；描边由 `.nav__icon` 统一设置。

- [x] **Step 2: 重写导航按钮标记**

每个按钮结构固定为：

```html
<button type="button" data-route="today" aria-current="page" aria-keyshortcuts="t" aria-describedby="nav-badge-today-desc">
  <svg class="nav__icon" aria-hidden="true" focusable="false"><use href="#icon-today"></use></svg>
  <span class="nav__text">今天</span>
  <span class="nav__aside"><span class="nav__badge" data-nav-badge="today" data-tone="alert" hidden aria-hidden="true"></span></span>
</button>
<span class="sr-only" id="nav-badge-today-desc" data-nav-badge-desc="today"></span>
```

- [x] **Step 3: 把“收集箱”移入主行动区，把品牌副标题移除**

主行动区包含今天与收集箱；品牌区只保留 20px 字标和 `WORKTODO` 文字；计划/任务/回顾组保持标签。

- [x] **Step 4: 运行现有侧栏 E2E，确认只有预期断言失败**

Run: `npx playwright test tests/e2e/sidebar-navigation.spec.js --workers=1`

Expected: FAIL，失败集中在“设置紧邻最后一项”的间距断言；其余标记、可访问名、窄屏可见性仍通过。

- [x] **Step 5: 检查可访问名未变化**

Run: `npx playwright test tests/e2e/ux-refactor.spec.js --workers=1 --grep "快捷键导航后侧栏选中项同步更新"`

Expected: PASS，`getByRole('button', { name: '今天', exact: true })` 等仍能命中。

---

### Task 2: 桌面排版：两列网格、主行动区分隔线、设置吸底

**Files:**
- Modify: `src/dashboard/index.css:28-138`（品牌、导航、底部区）

**Interfaces:**
- Consumes: Task 1 的 `.nav__icon`、`.nav__text`、`.nav__group--primary`、sprite。
- Produces: 桌面端内容列 x=28、文字列 x=56；设置入口在视口足够高时吸底。

- [x] **Step 1: 建立两列网格**

`.sidebar` 保持 `padding: var(--sp-7) var(--sp-5)`。`.brand-lockup`、`.nav__label` 左移 12px 到内容列：

```css
.brand-lockup { margin: 0 0 0 var(--sp-4); gap: var(--sp-3); }
.brand-mark { width: 20px; height: 20px; font-size: var(--fs-caption); border-radius: var(--r-sm); }
.brand { font-size: var(--fs-h3); }
.brand-note { display: none; }
.nav__label { margin: 0 var(--sp-4) var(--sp-2); }
```

导航按钮用 `border-left: 3px solid transparent` + `padding-left: 9px`，使内容从 28px 开始；图标 20px + 8px 间距，文字从 56px 开始。`3 + 9 = 12`，与现有 12px 左内边距等价但为选中色条留出稳定位置。

- [x] **Step 2: 添加图标与文字样式**

```css
.icon-sprite { position: absolute; width: 0; height: 0; overflow: hidden; }
.nav__icon {
  flex: 0 0 auto;
  width: 20px;
  height: 20px;
  color: var(--muted);
  fill: none;
  stroke: currentColor;
  stroke-width: 1.5;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.nav__text { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nav__group--primary .nav__icon { color: var(--teal); }
.nav button:hover .nav__icon,
.nav button[aria-current="page"] .nav__icon { color: var(--teal); }
```

- [x] **Step 3: 主行动区与设置区各一条细线**

```css
.nav__group--primary { margin-top: 0; padding-bottom: var(--sp-4); border-bottom: 1px solid var(--line); }
.nav { flex: 1 1 auto; }
.nav__footer { margin-top: auto; padding-top: var(--sp-4); border-top: 1px solid var(--line); }
```

品牌到主行动区之间只靠 `--sp-4` 留白，不再额外加 margin。

- [x] **Step 4: 运行桌面侧栏测试**

Run: `npx playwright test tests/e2e/sidebar-navigation.spec.js --workers=1 --grep "设置入口|深色主题|共用同一组基础样式"`

Expected: 除“紧邻最后一项”外全部通过；设置按钮仍在导航地标内、文字色 `--muted`、44px、14px。

- [x] **Step 5: 手动量三条基线**

在 1280×1000 下取 `.brand`、`[data-route="tomorrow"] .nav__text`、`.nav__label` 的 `getBoundingClientRect().left`，三者应在 1px 内相等；`.nav__icon` 左缘比文字列小 28px。

---

### Task 3: 窄屏与矮视口：保持 44px、无横向溢出

**Files:**
- Modify: `src/dashboard/index.css:2087-2134`（≤680px 覆盖）

**Interfaces:**
- Consumes: Task 2 的网格与图标。
- Produces: 390px 下导航仍为 row-wrap，分组标签隐藏，设置分隔线占满整行。

- [x] **Step 1: 调整窄屏品牌与导航网格**

`.brand-lockup` 保持 12px 左缩进；`.nav__group` 继续 `grid-template-columns: repeat(auto-fit, minmax(104px, 1fr))`；图标保留，`.nav button` 的 `border-left: 0`、`border-bottom: 2px` 规则保留。

- [x] **Step 2: 设置底部区在窄屏取消吸底**

```css
.nav { flex: none; }
.nav__footer { flex: 1 1 100%; margin-top: var(--sp-2); }
```

- [x] **Step 3: 运行窄屏测试**

Run: `npx playwright test tests/e2e/sidebar-navigation.spec.js --workers=1 --grep "390px|200% 缩放"`

Expected: PASS，所有 11 个条目可见、无横向溢出、选中态仍是下边框。

- [x] **Step 4: 运行矮视口测试**

Run: `npx playwright test tests/e2e/sidebar-navigation.spec.js --workers=1 --grep "矮窗口"`

Expected: PASS，`.nav` 的 `overflow-y` 为 `auto`，设置可聚焦。

- [x] **Step 5: 截图复核**

在 1440×900 与 390×844 各截一张，确认：品牌文字、分组标签、条目文字同一竖线；主行动区后只有一条细线；390px 下首屏内容没有被导航挤出。

---

### Task 4: 更新并新增侧栏 E2E 验收

**Files:**
- Modify: `tests/e2e/sidebar-navigation.spec.js`
- Modify: `docs/superpowers/designs/2026-09-17-worktodo-ui-design.md:305-316`

**Interfaces:**
- Consumes: Task 1–3 的 DOM 与样式。
- Produces: 对齐、图标、主行动区、吸底四类断言。

- [x] **Step 1: 把“设置紧邻最后一项”改为“设置吸底”**

断言设置仍在 `nav` 地标内，且在 1280×1000 下：

```js
const metrics = await dashboard.evaluate(() => {
  const sidebar = document.querySelector('.sidebar').getBoundingClientRect();
  const settings = document.querySelector('[data-route="settings"]').getBoundingClientRect();
  return { gapToBottom: sidebar.bottom - settings.bottom, paddingBottom: parseFloat(getComputedStyle(document.querySelector('.sidebar')).paddingBottom) };
});
expect(metrics.gapToBottom).toBeLessThanOrEqual(metrics.paddingBottom + 8);
```

- [x] **Step 2: 新增“两列基线”测试**

```js
const lefts = await dashboard.evaluate(() => ({
  brandMark: document.querySelector('.brand-mark').getBoundingClientRect().left,
  brandText: document.querySelector('.brand').getBoundingClientRect().left,
  label: document.querySelector('.nav__label').getBoundingClientRect().left,
  icon: document.querySelector('[data-route="tomorrow"] .nav__icon').getBoundingClientRect().left,
  text: document.querySelector('[data-route="tomorrow"] .nav__text').getBoundingClientRect().left,
}));
expect(Math.abs(lefts.brandText - lefts.text)).toBeLessThanOrEqual(1);
expect(Math.abs(lefts.label - lefts.icon)).toBeLessThanOrEqual(1);
expect(Math.abs(lefts.brandMark - lefts.icon)).toBeLessThanOrEqual(1);
expect(Math.abs((lefts.text - lefts.icon) - 28)).toBeLessThanOrEqual(1);
```

分组标签没有图标，所以它与图标同列（28px），不是与文字同列（56px）。

- [x] **Step 3: 新增“图标装饰性”测试**

遍历所有 `[data-route]`，断言各有一个 `.nav__icon`，`aria-hidden="true"`，计算宽度 20px；按钮可访问名仍与标签文字一致。

- [x] **Step 4: 新增“主行动区”测试**

断言 `.nav__group--primary` 含今天与收集箱两个 `[data-route]`，`borderBottomWidth` 为 1px；收集箱角标仍存在。

- [x] **Step 5: 更新规范 §4.11**

把“今天唯一无标签”“设置不吸底”“一律不使用图标”三条旧决策改写为：

- 主行动区：今天 + 收集箱，无分组标签，以一条 `--line` 细线与查阅区分隔。
- 两列网格：内容列 28px、文字列 56px；品牌字标、分组标签、图标同列。
- 图标：内联 SVG sprite、20px、1.5px 线宽、`currentColor`、`aria-hidden`；主行动区 teal、查阅区 muted、选中 teal；不引入图标字体或外部资源。
- 设置：`margin-top: auto` 吸底，仍在导航地标内；矮视口随导航滚动。

- [x] **Step 6: 运行侧栏与相关 E2E**

Run: `npx playwright test tests/e2e/sidebar-navigation.spec.js tests/e2e/ux-refactor.spec.js tests/e2e/responsive.spec.js --workers=1`

Expected: PASS。

---

### Task 5: 全量验证与打包

**Files:**
- 无新增文件

- [x] **Step 1: 语法与内联样式检查**

Run: `npm run check:syntax`

Expected: “内联样式检查通过”与“语法检查通过”。

- [x] **Step 2: 全量测试**

Run: `npm test`

Expected: 单元、共享 E2E、冲突 E2E、Web E2E 全部通过。

- [x] **Step 3: 打包校验**

Run: `npm run package` 与 `npm run verify:package`

Expected: `dist/WorkTodo-v1.11.0.zip` 生成并通过 Manifest V3、权限、CSP、allowlist 校验。

- [x] **Step 4: 本地预览**

Run: `npm run preview:edge`

Expected: Edge 打开工作区扩展，侧栏显示新排版；关闭上一次预览或重新加载扩展后再看。

- [x] **Step 5: 清理临时文件并复核工作区**

确认没有临时截图 spec、`dist/` 未误入版本控制、`git status` 只包含本次相关改动。
