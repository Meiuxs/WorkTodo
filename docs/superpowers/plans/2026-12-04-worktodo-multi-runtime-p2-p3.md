# WorkTodo 多运行时 P2/P3 实施计划（Web 完整视图、资料、目录备份、MCP）

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在已合并的 P1 基础上补齐 P2（Web 周/月/工作记录/资料视图、资料上传副本、Web 端导入导出、目录备份、批量资源计数）与 P3（stdio MCP server 与全部查询/写入工具）。

**Architecture:** 继续复用四层结构：`src/` 共享领域与服务、`server/` SQLite + HTTP、`cli/` 命令、新增 `mcp/` 协议层。Web 通过 HTTP 访问服务器数据；备份在服务器内新增专用端点，所有操作由外层 `withTransaction` 包裹；目录备份只在 CLI/服务器侧使用 `node:fs`；MCP 与 CLI 一样进程内直连 SQLite。

**Tech Stack:** Node.js 24、`node:sqlite`、`node:http`、`node:fs/promises`、原生浏览器 API、Node 内置 test runner、Playwright。

**Spec:** `docs/superpowers/specs/2026-12-03-worktodo-multi-runtime-design.md`（§9.3、§10、§11、§12、§13、§15.3、§15.4）

## Global Constraints

- 服务器/CLI/MCP 要求 Node.js `>=24`；运行时零第三方依赖。
- 扩展仍是 Manifest V3，`permissions` 只能是 `["storage"]`；扩展包只允许 `manifest.json` 与 `src/`。
- HTTP 只绑定回环地址；所有写请求校验 token、`Host`、`Origin`、`Content-Type`。
- 严格 CSP，不新增内联 `style`；`npm run check:syntax` 必须通过。
- 资料文件副本单文件上限 20MB；HTTP 请求体上限 32MB。
- 所有核心流程支持键盘操作和非颜色化状态表达；Web 端不提供「引用本机路径」。
- Git commit message 使用中文，格式 `类型：变更内容`。
- 每个任务结束前运行该任务列出的测试；最终验收运行完整 `npm test`。

## Review Focus

- **备份写入原子性**：`preview/import/export/clear` 必须在同一个数据库连接的外层 `withTransaction` 内执行；串行队列只解决 HTTP 进程内交错，不能替代事务。
- **批量资源计数**：必须一次请求返回全部任务计数，不能退化为逐任务 HTTP（N+1）。
- **目录备份双向路径安全**：导入与导出都要校验资源 ID 白名单、目标位于 `blobs/` 内、拒绝符号链接、拒绝超过 20MB 的文件。
- **MCP stdout 纯净**：stdout 只能出现协议消息；`cli/main.js` 的 `printResult` 不得作用于 `mcp`；日志写 stderr。
- **MCP 写入语义**：`update_task` 必须要求 `expectedRevision`；状态工具缺省时先读最新 revision；冲突返回 `isError: true` 且带最新任务与 revision；父任务级联必须显式 `force`。

---

### Task 1: 批量资源计数

**Files:**
- Modify: `src/data/contracts.js`
- Modify: `src/data/resource-repository.js`
- Modify: `server/storage/sqlite/resource-repository.js`
- Modify: `src/data/http-repository.js`
- Modify: `src/services/resource-service.js`
- Modify: `tests/helpers/fakes.js`
- Modify: `tests/contract/repository-suite.js`
- Test: `tests/data/http-repository.test.js`、`tests/services/resource-service.test.js`

**Interfaces:**
- Produces: `resources.countsForTasks() -> Promise<Record<string, number>>`，只为有关联资料的任务返回键；`ResourceService.countsForTasks()` 转发同一结果。

- [ ] **Step 1: 扩展契约表**

`src/data/contracts.js`：`REPOSITORY_METHODS` 是 `Object.freeze({...})`，每个值都是字符串数组；在 `resources` 数组的 `'listTaskIds'` 后加入 `'countsForTasks'`。`HTTP_COMMAND_METHODS` 是 `new Set([...])`，加入 `'resources.countsForTasks'`。不要加入 `NULLABLE_METHODS`（总是返回对象）。

- [ ] **Step 2: 写失败测试**

`tests/contract/repository-suite.js` 当前只有 tasks/tags 用例，没有 resources 分组，也没有 `baseTask`/`eventFor`/`urlResource`。`createTask` 已从 `../../src/domain/task.js` 导入。在 `registerRepositoryContract` 内部新增（四类适配器都会跑到）：

```js
test(`${label}：批量资料计数按任务聚合`, () => withRepositories(createRepositories, async ({ tasks, resources }) => {
  const makeTask = (id) => createTask({ title: id }, NOW, id);
  const createEvent = (task) => ({
    id: `e-${task.id}`, taskId: task.id, type: 'CREATE', occurredAt: NOW, detail: null,
  });
  const urlResource = (id) => ({
    id, type: 'url', title: id, note: '', url: 'https://example.com/', fileName: null,
    mimeType: null, size: null, content: null, storageMode: null, revision: 0,
    createdAt: NOW, updatedAt: NOW, blob: null, copyIncluded: null,
  });
  const taskA = makeTask('count-a');
  const taskB = makeTask('count-b');
  const taskC = makeTask('count-c');
  for (const task of [taskA, taskB, taskC]) await tasks.create(task, createEvent(task));
  const first = await resources.create(urlResource('count-r1'));
  const second = await resources.create(urlResource('count-r2'));
  await resources.attachTask(taskA.id, first.id);
  await resources.attachTask(taskA.id, second.id);
  await resources.attachTask(taskB.id, first.id);
  assert.deepEqual(await resources.countsForTasks(), {
    [taskA.id]: 2,
    [taskB.id]: 1,
  });
}));
```

同一 Step 在 `tests/services/resource-service.test.js` 加一条：构造 fake repository（文件内已有）带 `countsForTasks`，断言服务原样转发。

- [ ] **Step 3: 实现四个适配器**

IndexedDB（`src/data/resource-repository.js`）：该类没有 `#store`，只有私有字段 `#database` 与 `#getDatabase()`；文件内已有模块级 `transactionResult(transaction)`：

```js
async countsForTasks() {
  const database = await this.#getDatabase();
  const transaction = database.transaction('taskResources', 'readonly');
  const request = transaction.objectStore('taskResources').index('taskId').openCursor();
  const counts = {};
  request.onsuccess = () => {
    const cursor = request.result;
    if (cursor === null) return;
    const taskId = cursor.value.taskId;
    counts[taskId] = (counts[taskId] ?? 0) + 1;
    cursor.continue();
  };
  await transactionResult(transaction);
  return counts;
}
```

SQLite（`server/storage/sqlite/resource-repository.js`，句柄是 `this.#connection.db`）：

```js
async countsForTasks() {
  const rows = this.#connection.db.prepare(
    'SELECT taskId, COUNT(*) AS count FROM task_resources GROUP BY taskId',
  ).all();
  const counts = {};
  for (const row of rows) counts[row.taskId] = Number(row.count);
  return counts;
}
```

InMemory（`tests/helpers/fakes.js` 的 `InMemoryResourceRepository`，内部集合是私有 `#relations`）：

```js
async countsForTasks() {
  const counts = {};
  for (const relation of this.#relations.values()) {
    counts[relation.taskId] = (counts[relation.taskId] ?? 0) + 1;
  }
  return counts;
}
```

HTTP（`src/data/http-repository.js`）的 `resources` 映射加入：

```js
countsForTasks: method('resources', 'countsForTasks'),
```

`src/services/resource-service.js` 增加转发：

```js
async countsForTasks() {
  return this.#repository.countsForTasks();
}
```

- [ ] **Step 4: 写 HTTP 单请求测试**

`tests/data/http-repository.test.js` 的 `createHarness` 会记录 `calls`。加入：

```js
test('countsForTasks 只发一次 HTTP 指令并返回对象', async () => {
  const { repositories, calls } = createHarness(async () => success({ t1: 2, t2: 1 }));
  assert.deepEqual(await repositories.resources.countsForTasks(), { t1: 2, t2: 1 });
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body, { repo: 'resources', method: 'countsForTasks', args: [] });
});
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/contract/in-memory.test.js tests/contract/indexeddb.test.js tests/contract/sqlite.test.js tests/contract/http.test.js tests/data/http-repository.test.js tests/services/resource-service.test.js`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add src/data/contracts.js src/data/resource-repository.js server/storage/sqlite/resource-repository.js src/data/http-repository.js src/services/resource-service.js tests/helpers/fakes.js tests/contract tests/data/http-repository.test.js tests/services/resource-service.test.js
git commit -m "新增：批量资源计数契约与实现"
```

---

### Task 2: Web 启用完整视图与设置分区

**Files:**
- Modify: `src/web/main.js`
- Modify: `src/dashboard/app.js`
- Modify: `src/dashboard/views/settings-view.js`
- Test: `tests/e2e-web/views.spec.js`（新增）、`tests/e2e-web/core.spec.js`（改写既有断言）

**Interfaces:**
- Produces: Web 能力 `views: ['today','tomorrow','week','month','inbox','all','completed','trash','history','settings']`、`settingsSections: ['appearance','categories','tags','shortcuts']`；`badges` 与 `welcome` 真正生效。`resources` 留到 Task 3，`data`/`danger` 留到 Task 4。

- [ ] **Step 1: 写失败 E2E**

`tests/e2e-web/views.spec.js`：

```js
import { test, expect } from './fixtures.js';

test('Web 导航暴露周/月/工作记录且路由可直达', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/week`);
  await expect(page.locator('#page-title')).toHaveText('本周');
  await page.locator('[data-route="month"]').click();
  await expect(page.locator('#page-title')).toHaveText('月历');
  await page.goto(`${webApp.url}dashboard/#/history`);
  await expect(page.locator('#page-title')).toHaveText('工作记录');
});

test('Web 设置页显示外观与快捷键，且不显示数据管理', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await expect(page.getByRole('heading', { name: '外观' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '快捷键' })).toBeVisible();
  await expect(page.locator('#data-management')).toHaveCount(0);
  await expect(page.locator('#clear-all-data')).toHaveCount(0);
  await expect(page.locator('a[href*="welcome"]')).toHaveCount(0);
});

test('Web 主题跟随系统偏好并在设置后保留', async ({ page, webApp }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await page.getByLabel('主题').selectOption('system');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
});

test('另一个工作台页面新增任务后，聚焦本页会刷新', async ({ page, context, webApp }) => {
  const other = await context.newPage();
  await page.goto(`${webApp.url}dashboard/#/today`);
  await other.goto(`${webApp.url}dashboard/#/today`);
  await other.fill('#quick-add-title', '别处新增');
  await other.selectOption('#quick-add-date', 'today');
  await other.click('#quick-add button[type="submit"]');
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('[data-task-id]').filter({ hasText: '别处新增' })).toBeVisible();
});
```

- [ ] **Step 2: 运行确认失败**

Run: `npm run test:e2e:web -- tests/e2e-web/views.spec.js`
Expected: FAIL（周/月/工作记录回退今日、设置分区缺失）。

- [ ] **Step 3: 更新能力并补门控**

`src/web/main.js` 的 `capabilities` 改为：

```js
capabilities: {
  referenceFiles: false,
  badges: false,
  resources: false,
  welcome: false,
  serverData: true,
  views: ['today', 'tomorrow', 'week', 'month', 'inbox', 'all', 'completed', 'trash', 'history', 'settings'],
  settingsSections: ['appearance', 'categories', 'tags', 'shortcuts'],
},
```

`data` 与 `danger` 分区本任务不启用：此时 Web 的 `backupService` 仍是本地实现，HTTP 仓储没有暴露 `exportAll/replaceAll`，提前渲染会得到可点击但必报错的按钮。Task 4 接入 `http-backup-service` 后再加入。

`src/dashboard/app.js`：仅当 `capabilities.badges` 为真时创建并刷新 `navBadges`；否则 `navBadges` 用空对象 `{ refresh() {} }`，避免无谓 HTTP。

`src/dashboard/views/settings-view.js`：`appearance` 分区里的欢迎页链接（`href="../welcome/index.html"`）只在 `capabilities.welcome` 为真时渲染；默认 capabilities 对象补 `welcome: false`、`serverData: false`。主题选择框不受影响。

同时更新 `tests/e2e-web/core.spec.js`：
- 第 20-26 行「隐藏路由回退到今日」改为「未知路由回退到今日」：访问 `#/unknown`，断言 `#page-title` 为「今日工作」、`[data-route="today"]` 可见。
- 第 28-37 行设置页用例：断言「外观」「分类」「标签」「快捷键」可见，`#data-management` 与 `#clear-all-data` 仍为 0，无脚本错误。

- [ ] **Step 4: 运行测试**

Run: `npm run test:e2e:web`
Expected: PASS（`views.spec.js`、改写后的 `core.spec.js` 及其余 Web 用例全部通过）。

- [ ] **Step 5: 提交**

```bash
git add src/web/main.js src/dashboard/app.js src/dashboard/views/settings-view.js tests/e2e-web/views.spec.js tests/e2e-web/core.spec.js
git commit -m "新增：Web 启用完整视图与设置分区"
```

---

### Task 3: Web 资料视图与批量计数

**Files:**
- Modify: `src/web/main.js`
- Modify: `src/dashboard/app.js`
- Modify: `src/dashboard/views/resources-view.js`
- Test: `tests/e2e-web/resources.spec.js`、`tests/services/resource-service.test.js`

**Interfaces:**
- Consumes: Task 1 的 `ResourceService.countsForTasks()`。
- Produces: Web `resources: true` 且 `views` 加入 `'resources'`；`getResourceCounts()` 一次请求返回 `Map<taskId, number>`；资料视图隐藏「保存副本」开关并强制副本模式。

- [ ] **Step 1: 写失败 E2E**

`tests/e2e-web/resources.spec.js`：

```js
import { test, expect } from './fixtures.js';

test('Web 资料视图可创建 URL 资料', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/resources`);
  await expect(page.getByRole('heading', { name: '资料收集箱' })).toBeVisible();
  await page.getByRole('button', { name: '立即添加第一份资料' }).click();
  await page.getByLabel('资料名称').fill('需求链接');
  await page.getByLabel('网页链接').fill('https://example.com/spec');
  await page.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByText('需求链接', { exact: true })).toBeVisible();
});

test('Web 上传文件资料时强制保存副本且不显示选择项', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/resources`);
  await page.getByRole('button', { name: '立即添加第一份资料' }).click();
  await page.getByLabel('资料类型').selectOption('file');
  await expect(page.getByText('保存一份副本（单个文件不超过 20 MB）')).toHaveCount(0);
  await page.getByLabel('资料名称').fill('规格文件');
  await page.getByLabel('本地文件').setInputFiles({
    name: '规格.txt', mimeType: 'text/plain', buffer: Buffer.from('hello'),
  });
  await page.getByRole('button', { name: '保存资料' }).click();
  await expect(page.getByText('规格文件', { exact: true })).toBeVisible();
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
```

（资料表单字段的可访问名是「资料名称」「网页链接」「资料类型」「本地文件」；空资料箱只有「立即添加第一份资料」一个入口。）

- [ ] **Step 2: 运行确认失败**

Run: `npm run test:e2e:web -- tests/e2e-web/resources.spec.js`
Expected: FAIL（`#/resources` 尚不在 `views` 中，回退今日）。

- [ ] **Step 3: 实现**

`src/web/main.js`：`views` 加入 `'resources'`，`resources: true`。

`src/dashboard/app.js`：把当前逐任务 `listTaskIds` 的 `getResourceCounts`（62-66 行，N+1）改为：

```js
const getResourceCounts = capabilities.resources
  ? async () => {
      const counts = await resourceService.countsForTasks();
      return new Map(Object.entries(counts));
    }
  : undefined;
```

（保留能力为 false 时返回 `undefined`；调用方都写成 `getResourceCounts?.(...)`。）

`src/dashboard/views/resources-view.js`：
- `createResourcesView` 参数增加 `referenceFiles = true`。
- `updateCreateType()` 中副本复选框显隐条件改为 `!referenceFiles || selected !== 'file' || editingResource !== null`。
- 提交分支改为 `saveCopy: referenceFiles ? createForm.querySelector('[data-resource-copy]').checked : true`。

`src/dashboard/app.js` 创建资料视图时传入 `referenceFiles: capabilities.referenceFiles`。

`tests/services/resource-service.test.js` 补一条超限用例：`createFile` 传入 `size` 超过 `MAX_RESOURCE_COPY_BYTES` 的文件时抛 `ValidationError`（若既有用例已覆盖，保留即可并注明）。

- [ ] **Step 4: 运行测试**

Run: `npm run test:e2e:web -- tests/e2e-web/resources.spec.js && node --test tests/services/resource-service.test.js`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/web/main.js src/dashboard/app.js src/dashboard/views/resources-view.js tests/e2e-web/resources.spec.js tests/services/resource-service.test.js
git commit -m "新增：Web 资料视图与批量计数"
```

---

### Task 4: 服务器备份端点与 Web 导入导出

**Files:**
- Create: `server/http/serial-queue.js`
- Create: `server/http/backup.js`
- Modify: `server/http/command.js`
- Modify: `server/http/server.js`
- Modify: `server/app.js`
- Modify: `src/services/backup-service.js`
- Create: `src/data/http-backup-service.js`
- Modify: `src/web/main.js`
- Modify: `src/dashboard/views/settings-view.js`
- Modify: `docs/superpowers/specs/2026-12-03-worktodo-multi-runtime-design.md`
- Test: `tests/server/serial-queue.test.js`、`tests/server/http-backup.test.js`、`tests/data/http-backup-service.test.js`、`tests/services/backup-service.test.js`、`tests/e2e-web/backup.spec.js`、`tests/e2e-web/core.spec.js`

**Interfaces:**
- Produces: `POST /api/v1/backup/preview`、`POST /api/v1/backup/import`、`POST /api/v1/backup/clear`、`GET /api/v1/backup/export`；均要求 `X-WorkTodo-Token`，POST 还要求 `application/json`。
- Produces: `createHttpBackupService({ baseUrl, getConfig })`，方法：`previewImport(text)`、`importBackup(text, mode)`、`clearAllData()`、`createBackup()`、`serializeBackup(snapshot)`。

- [ ] **Step 1: 共享串行队列**

`server/http/serial-queue.js`：

```js
export function createSerialQueue() {
  let tail = Promise.resolve();
  return {
    run(fn) {
      const task = tail.then(fn);
      tail = task.catch(() => {});
      return task;
    },
  };
}
```

`server/http/command.js`：删掉本地 `let tail`，改为 `createCommandHandler({ repositories, now, generateId, queue = createSerialQueue() })`，`handle` 返回 `queue.run(() => execute(command))`。现有测试保持不变通过。

新增 `tests/server/serial-queue.test.js`：
- 两个任务按调用顺序执行（FIFO）；
- 第一个 reject 后第二个仍执行，且 `run` 的返回值分别 resolve/reject。

- [ ] **Step 2: 备份预览纳入资源 revision 与关联关系**

`src/services/backup-service.js` 当前 `conflictsFor` 把同 ID 一律视为冲突。改为：
- 资源冲突按 `revision` 或 `updatedAt` 变化判断；
- `taskResources` 按 `(taskId, resourceId)` 的新增/删除/变化逐条计入，条目形如 `{ entity: 'taskResources', id: 'taskId:resourceId', local, incoming }`（缺的一侧为 `null`）。
- `previewImport` 与 `#mergeImport` 调用 `allConflicts` 时把 `currentResources.taskResources` 一并传入。

在 `tests/services/backup-service.test.js` 补两条：资源 revision 变化产生冲突；关联新增/删除产生 `taskResources` 冲突。相同 revision 与相同关联不产生冲突。

- [ ] **Step 3: 备份处理器（外层事务）**

`server/http/backup.js`：

```js
import { ValidationError } from '../../src/domain/errors.js';

const ACTIONS = new Set(['preview', 'import', 'clear', 'export']);

export function createBackupHandler({ backupService, queue, withTransaction }) {
  return function handleBackup(action, body) {
    if (!ACTIONS.has(action)) throw new ValidationError(`不支持的备份操作：${action}`);
    return queue.run(() => {
      if (action === 'preview') {
        if (typeof body?.text !== 'string') throw new ValidationError('缺少备份内容');
        return withTransaction(() => backupService.previewImport(body.text), 'DEFERRED');
      }
      if (action === 'import') {
        if (typeof body?.text !== 'string') throw new ValidationError('缺少备份内容');
        if (body.mode !== 'merge' && body.mode !== 'replace') throw new ValidationError('导入方式必须是 merge 或 replace');
        return withTransaction(() => backupService.importBackup(body.text, body.mode), 'IMMEDIATE');
      }
      if (action === 'export') {
        // createBackup 会写 lastExportedAt；DEFERRED 下读快照后升级写锁会
        // 在并发写入时立即返回 SQLITE_BUSY_SNAPSHOT，因此必须 IMMEDIATE。
        return withTransaction(async () => {
          const snapshot = await backupService.createBackup();
          return backupService.serializeBackup(snapshot);
        }, 'IMMEDIATE');
      }
      return withTransaction(() => backupService.clearAllData(), 'IMMEDIATE');
    });
  };
}
```

说明：串行队列只覆盖本进程 HTTP 请求；`withTransaction` 持有 SQLite 写锁，才能防止 CLI/MCP 进程在 `replaceAll` 之间插入写入。

- [ ] **Step 4: HTTP 路由**

`server/http/server.js`：`createHttpServer` 增加 `backupHandler` 参数。路由必须插在 `/api/v1/data` 分支（219-222 行）之后、通用 `GET/HEAD` 拦截（223 行）之前：

```js
if (pathname === '/api/v1/backup/export') {
  if (req.method !== 'GET') { json(res, 405, errorBody('METHOD', '只支持 GET')); return; }
  if (req.headers['x-worktodo-token'] !== token) { json(res, 401, errorBody('UNAUTHORIZED', '令牌无效')); return; }
  const payload = await backupHandler('export');
  res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': 'attachment; filename="worktodo-backup.json"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(payload);
  return;
}
if (pathname.startsWith('/api/v1/backup/')) {
  const action = pathname.slice('/api/v1/backup/'.length);
  if (!['preview', 'import', 'clear'].includes(action)) { json(res, 404, errorBody('NOT_FOUND', '未知备份操作')); return; }
  if (req.method !== 'POST') { json(res, 405, errorBody('METHOD', '只支持 POST')); return; }
  if (req.headers['x-worktodo-token'] !== token) { json(res, 401, errorBody('UNAUTHORIZED', '令牌无效')); return; }
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
    json(res, 415, errorBody('CONTENT_TYPE', '需要 application/json')); return;
  }
  const raw = await readBody(req, bodyLimit);
  let body;
  try { body = JSON.parse(raw); } catch { json(res, 400, errorBody('VALIDATION', '请求体不是合法 JSON')); return; }
  const result = await backupHandler(action, body);
  json(res, 200, { ok: true, result: result ?? null });
  return;
}
```

外层 `catch` 已用 `toHttpError(error)` 映射 `ValidationError` 等错误，无需局部 try/catch。

`server/app.js`：`const queue = createSerialQueue();`，`createCommandHandler({ repositories, generateId, now: () => new Date().toISOString(), queue })`，`const backupHandler = createBackupHandler({ backupService: services.backupService, queue, withTransaction: services.withTransaction });`，传给 `createHttpServer({ ..., backupHandler })`。

- [ ] **Step 5: Web 备份客户端**

`src/data/http-backup-service.js`：复制 `http-repository.js` 的 `getConfig` 缓存、401 刷新后重试一次、错误解析方式。方法：

```js
async previewImport(text) { return this.#post('preview', { text }); }
async importBackup(text, mode) { return this.#post('import', { text, mode }); }
async clearAllData() { return this.#post('clear', {}); }
async createBackup() {
  const response = await this.#fetch('/api/v1/backup/export', { method: 'GET' });
  // 非 2xx 时解析 error.message 抛错；401 刷新配置后重试一次
  return response.json();
}
serializeBackup(snapshot) { return JSON.stringify(snapshot, null, 2); }
```

`src/web/main.js`：`backupService` 改为 `createHttpBackupService({ baseUrl: location.origin, getConfig: loadConfig })`；`settingsSections` 加入 `'data'`、`'danger'`。

`src/dashboard/views/settings-view.js`：
- `#export-csv` 按钮只在 `csvService !== null` 时渲染（Web 为 null），可用 `parts.push` 分段拼接。
- 数据管理说明按 `capabilities.serverData` 切换：
  - 扩展：`扩展卸载会清除本地数据。重要工作请定期导出 JSON 备份。`
  - Web：`数据保存在服务器数据目录；删除该目录会丢失数据。扩展与本工作台不自动同步。`

- [ ] **Step 6: 修正规格**

`docs/superpowers/specs/2026-12-03-worktodo-multi-runtime-design.md` §12.1 的导入规则改为：

```markdown
- Web 端导入由服务器进程内执行，不要求为导入停止服务器；服务器使用外层 `BEGIN IMMEDIATE` 事务完成导入，提交前其他进程的写入会等待或按重试策略返回忙碌错误。
- CLI/MCP 直接打开数据库的导入仍必须在服务器停止时执行。Web 导入期间请避免用 CLI/MCP 写同一数据目录；跨进程写入无法由服务器的 HTTP 串行队列协调。
```

不要保留「服务器是唯一写入者」的表述。

- [ ] **Step 7: 测试**

`tests/server/http-backup.test.js`（真实 `createServerApp` + 临时目录）：
- 无 token 的 preview/import/clear 返回 401；GET export 无 token 返回 401。
- preview 返回 `taskCount`。
- import merge 后任务数增加。
- export 返回可解析 JSON 且含 `schemaVersion`、`Content-Disposition`。
- clear 后任务为 0。

`tests/server/serial-queue.test.js`：见 Step 1。

`tests/data/http-backup-service.test.js`：假 fetch 断言路径、token、401 后刷新配置重试一次。

`tests/e2e-web/backup.spec.js`：
- 设置页点击 `#export-backup`，`page.waitForEvent('download')` 的 `suggestedFilename()` 以 `.json` 结尾。
- 用 `#import-file` 上传一份最小备份，确认导入后今日列表出现任务。
- 清空数据（`#clear-all-data` → 确认对话框）后任务消失。

`tests/e2e-web/core.spec.js`：设置页用例改为断言 `#data-management` 与 `#clear-all-data` 可见。

- [ ] **Step 8: 运行测试**

Run: `node --test tests/server/serial-queue.test.js tests/server/http-backup.test.js tests/data/http-backup-service.test.js tests/services/backup-service.test.js && npm run test:e2e:web`
Expected: PASS。

- [ ] **Step 9: 提交**

```bash
git add server/http/serial-queue.js server/http/backup.js server/http/command.js server/http/server.js server/app.js src/services/backup-service.js src/data/http-backup-service.js src/web/main.js src/dashboard/views/settings-view.js docs/superpowers/specs/2026-12-03-worktodo-multi-runtime-design.md tests/server tests/data/http-backup-service.test.js tests/services/backup-service.test.js tests/e2e-web
git commit -m "新增：服务器备份端点与 Web 导入导出"
```

---

### Task 5: CLI 剩余任务命令

**Files:**
- Create: `cli/commands/edit.js`、`cli/commands/search.js`、`cli/commands/restore.js`、`cli/commands/untrash.js`、`cli/commands/cancel.js`
- Modify: `cli/commands/index.js`
- Modify: `cli/commands/add.js`（复用日期解析）
- Modify: `cli/args.js`
- Modify: `cli/main.js`（用法文本）
- Test: `tests/cli/cli-more-commands.test.js`

**Interfaces:**
- `edit <id>` 支持 `--title --description --date --time --due-time --priority --starred --category --tags`。
- `restore <id> [--force]`；`untrash <id>`；`cancel <id>`；`search <text>`。
- `resolveDateOption(value)`：`inbox → null`、`today → 本地今天`、`tomorrow → 明天`，其余原样返回。

- [ ] **Step 1: 写失败测试**

`tests/cli/cli-more-commands.test.js`（用临时数据目录 spawn CLI）：
- `edit` 改标题与 `--date tomorrow` 后 `show --json` 反映新标题与明天日期；
- 第二次 `edit --expect-revision 0` 退出 4；
- `restore` 父任务不带 `--force` 退出非 0 且提示 force，带 `--force` 成功；
- `trash` 后 `untrash` 恢复；
- `cancel` 后 `show --json` 的 `lifecycle` 为 `cancelled`；
- `search 关键词` 命中标题，不含回收站任务。

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/cli/cli-more-commands.test.js`
Expected: FAIL（未知命令）。

- [ ] **Step 3: 实现**

`cli/args.js`：`VALUE_OPTIONS` 加入 `'title'`、`'description'`、`'priority'`、`'category'`、`'tags'`、`'starred'`、`'dir'`；常量仍为模块内 `const`，不需要导出。新增导出：

```js
import { addLocalDays, toLocalDate } from '../src/domain/dates.js';

export function resolveDateOption(value) {
  const today = toLocalDate(new Date());
  if (value === 'inbox') return null;
  if (value === 'today') return today;
  if (value === 'tomorrow') return addLocalDays(today, 1);
  return value;
}
```

`cli/commands/add.js` 改用 `resolveDateOption(parsed.options.date ?? 'today')`，保持行为不变。

`cli/commands/edit.js`：

```js
import { UsageError, resolveDateOption } from '../args.js';
import { expectedRevision, resolveTask } from './resolve-task.js';

export async function editCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  const changes = {};
  for (const key of ['title', 'description', 'priority', 'startTime', 'dueTime']) {
    const option = key === 'startTime' ? 'time' : key === 'dueTime' ? 'due-time' : key;
    if (parsed.options[option] !== undefined) changes[key] = parsed.options[option];
  }
  if (parsed.options.date !== undefined) changes.scheduledDate = resolveDateOption(parsed.options.date);
  if (parsed.options.starred !== undefined) {
    if (!['true', 'false'].includes(parsed.options.starred)) throw new UsageError('--starred 只接受 true 或 false');
    changes.starred = parsed.options.starred === 'true';
  }
  if (parsed.options.category !== undefined) {
    const categories = await context.taskService.listCategories();
    const match = categories.find((item) => item.id === parsed.options.category || item.name === parsed.options.category);
    if (match === undefined) throw new UsageError(`找不到分类 ${parsed.options.category}`);
    changes.categoryId = match.id;
  }
  if (parsed.options.tags !== undefined) {
    const tags = await context.tagService.list();
    changes.tagIds = parsed.options.tags.split(',').filter(Boolean).map((value) => {
      const match = tags.find((tag) => tag.id === value || tag.name === value);
      if (match === undefined) throw new UsageError(`找不到标签 ${value}`);
      return match.id;
    });
  }
  return context.taskService.edit(task.id, changes, expectedRevision(parsed, task));
}
```

`restore.js`：

```js
export async function restoreCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.subtaskService.restoreParent(task.id, expectedRevision(parsed, task), {
    force: parsed.options.force === true,
  });
}
```

`untrash.js` / `cancel.js`：先 `resolveTask`，再 `taskService.untrash/cancel(task.id, expectedRevision(parsed, task))`。

`search.js`：

```js
const text = parsed.positionals.join(' ').trim();
if (text === '') throw new UsageError('search 需要关键词');
return context.query.search({ text });
```

在 `COMMANDS` 注册 5 个命令，并更新 `USAGE` 与 `--help` 文本。

- [ ] **Step 4: 运行测试**

Run: `node --test tests/cli/cli-more-commands.test.js tests/cli/cli-foundation.test.js tests/cli/cli-concurrency.test.js`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add cli/commands cli/args.js cli/main.js tests/cli/cli-more-commands.test.js
git commit -m "新增：CLI 编辑、搜索与恢复命令"
```

---

### Task 6: 目录备份（导出/导入）

**Files:**
- Create: `server/backup/directory.js`
- Modify: `src/services/backup-service.js`
- Modify: `cli/commands/import.js`、`cli/commands/export.js`
- Test: `tests/server/directory-backup.test.js`、`tests/cli/cli-directory-backup.test.js`

**Interfaces:**
- `exportDirectoryBackup({ targetDir, backupService, withTransaction }) -> { fileCount, taskCount }`
- `importDirectoryBackup({ sourceDir, backupService, withTransaction }) -> importResult & { missingBlobs: string[] }`
- `BackupService.createBackup({ includeBlobs = false } = {})`
- `BackupService.importBackup(text, mode, { blobs } = {})`

- [ ] **Step 1: 写失败测试**

`tests/server/directory-backup.test.js`（真实 SQLite 临时目录）：
- 导出后存在 `backup.json` 与 `blobs/<id>`，`backup.json` 中该资源 `blob === null`、`copyIncluded === false`、`resourceCopyWarnings === 0`；`blobs/<id>` 内容与原始 Blob 一致。
- 导入到新数据目录后，`repositories.resources.get(id, { includeBlob: true })` 返回 Blob 且内容一致。
- 删除 `blobs/<id>` 后导入成功，`missingBlobs` 含该 id，资源 `copyIncluded === false`。
- `backup.json` 中资源 ID 为 `../evil` 时抛 `ValidationError`，数据库无变化。
- `blobs/<id>` 是符号链接时抛 `ValidationError`。
- 目标目录已存在时抛 `ValidationError`，且父目录没有残留 `.worktodo-export-*`。

`tests/cli/cli-directory-backup.test.js`：`export --dir <dir>` 退出 0；`import <dir>` 不带 `--replace` 退出 3；带 `--replace` 后 `list` 数量正确。

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/directory-backup.test.js`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 允许 createBackup 导出 Blob**

`src/services/backup-service.js`：

```js
async createBackup({ includeBlobs = false } = {}) {
  const snapshot = await this.#repository.exportAll();
  const resourceSnapshot = this.#resourceRepository?.exportAll
    ? await this.#resourceRepository.exportAll({ includeBlobs })
    : { resources: [], taskResources: [] };
  const resources = resourceSnapshot.resources.map((resource) => ({
    ...resource,
    blob: includeBlobs && resource.blob instanceof Blob ? resource.blob : null,
    copyIncluded: resource.storageMode === 'copy' ? false : null,
  }));
  // ...其余字段保持原样
  resourceCopyWarnings: includeBlobs ? 0 : resources.filter((resource) => resource.storageMode === 'copy').length,
}
```

`importBackup` 增加第三参数（只影响 replace）：

```js
async importBackup(text, mode, { blobs } = {}) {
  if (!['merge', 'replace'].includes(mode)) throw new ValidationError('导入模式必须是 merge 或 replace');
  const backup = this.validateBackup(text);
  if (mode === 'merge') return this.#mergeImport(backup);
  const withBlobs = blobs === undefined ? backup : {
    ...backup,
    resources: backup.resources.map((resource) => {
      if (resource.storageMode !== 'copy') return resource;
      const blob = blobs.get(resource.id);
      return blob === undefined ? resource : { ...resource, blob, copyIncluded: true };
    }),
  };
  return this.#replaceImport(withBlobs);
}
```

- [ ] **Step 4: 实现目录模块**

`server/backup/directory.js` 要点：

```js
import { mkdir, mkdtemp, readFile, rename, rm, stat, lstat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ValidationError } from '../../src/domain/errors.js';
import { MAX_RESOURCE_COPY_BYTES } from '../../src/domain/resource.js';

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

async function blobPath(blobsDir, id) {
  if (!SAFE_ID.test(id)) throw new ValidationError(`资料 ID 不安全：${id}`);
  const base = path.resolve(blobsDir);
  const target = path.resolve(base, id);
  if (!target.startsWith(base + path.sep)) throw new ValidationError(`资料路径越界：${id}`);
  return target;
}
```

导出：

```js
export async function exportDirectoryBackup({ targetDir, backupService, withTransaction }) {
  const resolvedTarget = path.resolve(targetDir);
  let exists = true;
  try {
    await stat(resolvedTarget);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    exists = false;
  }
  if (exists) throw new ValidationError('目标目录已存在');

  const temp = await mkdtemp(path.join(path.dirname(resolvedTarget), '.worktodo-export-'));
  try {
    const snapshot = await withTransaction(
      () => backupService.createBackup({ includeBlobs: true }),
      'DEFERRED',
    );
    const blobsDir = path.join(temp, 'blobs');
    await mkdir(blobsDir);
    let fileCount = 0;
    for (const resource of snapshot.resources) {
      if (!(resource.blob instanceof Blob)) continue;
      await writeFile(await blobPath(blobsDir, resource.id), Buffer.from(await resource.blob.arrayBuffer()));
      fileCount += 1;
    }
    const metadata = {
      ...snapshot,
      resources: snapshot.resources.map(({ blob, ...rest }) => ({
        ...rest,
        blob: null,
        copyIncluded: rest.storageMode === 'copy' ? false : null,
      })),
      resourceCopyWarnings: 0,
    };
    await writeFile(path.join(temp, 'backup.json'), backupService.serializeBackup(metadata));
    await rename(temp, resolvedTarget);
    return { fileCount, taskCount: snapshot.tasks.length };
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}
```

导入：

```js
export async function importDirectoryBackup({ sourceDir, backupService, withTransaction }) {
  const resolvedSource = path.resolve(sourceDir);
  const text = await readFile(path.join(resolvedSource, 'backup.json'), 'utf8');
  const backup = backupService.validateBackup(text);
  const blobsDir = path.join(resolvedSource, 'blobs');
  const blobs = new Map();
  const missingBlobs = [];
  for (const resource of backup.resources) {
    if (resource.storageMode !== 'copy') continue;
    const file = await blobPath(blobsDir, resource.id);
    try {
      const info = await lstat(file);
      if (info.isSymbolicLink()) throw new ValidationError(`资料文件不能是符号链接：${resource.id}`);
      if (info.size > MAX_RESOURCE_COPY_BYTES) throw new ValidationError(`资料文件超过 20MB：${resource.id}`);
      const buffer = await readFile(file);
      blobs.set(resource.id, new Blob([buffer], { type: resource.mimeType ?? '' }));
    } catch (error) {
      if (error.code === 'ENOENT') { missingBlobs.push(resource.id); continue; }
      throw error;
    }
  }
  const result = await withTransaction(
    () => backupService.importBackup(text, 'replace', { blobs }),
    'IMMEDIATE',
  );
  return { ...result, missingBlobs };
}
```

- [ ] **Step 5: CLI 接入**

`cli/commands/export.js`：`parsed.options.dir` 存在时，在检查 positional 之前调用 `exportDirectoryBackup({ targetDir: parsed.options.dir, backupService: context.backupService, withTransaction: context.withTransaction })`，返回 `{ dir, fileCount, taskCount }`。

`cli/commands/import.js`：先 `stat(parsed.positionals[0])`；是目录时要求 `parsed.options.replace === true`（否则 `ValidationError`，退出码 3，与 `restore --force` 一致），仍先做 `isServerRunning(context.dataDir)` 检查，然后调用 `importDirectoryBackup({ sourceDir, backupService: context.backupService, withTransaction: context.withTransaction })`，结果附带 `missingBlobs`。文件路径保持现有 JSON 导入逻辑。

- [ ] **Step 6: 运行测试**

Run: `node --test tests/server/directory-backup.test.js tests/cli/cli-directory-backup.test.js tests/services/backup-service.test.js`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add server/backup/directory.js src/services/backup-service.js cli/commands/import.js cli/commands/export.js tests/server/directory-backup.test.js tests/cli/cli-directory-backup.test.js tests/services/backup-service.test.js
git commit -m "新增：目录备份导入导出"
```

---

### Task 7: MCP 协议核心

**Files:**
- Create: `mcp/protocol.js`、`mcp/tools.js`、`mcp/main.js`
- Create: `cli/commands/mcp.js`
- Modify: `cli/commands/index.js`、`cli/main.js`、`package.json`
- Create: `server/runtime/version.js`
- Test: `tests/mcp/protocol.test.js`、`tests/mcp/stdio.test.js`、`tests/mcp/server.test.js`

**Interfaces:**
- `createMcpServer({ tools, version, output, log })` 处理单条消息；`startMcpServer({ dataDir, version, input, output, log })` 读行并分发。
- `createTools({ services })` 当前返回 `[]`，Task 8/9 扩展。
- `initialize` 支持 `2025-11-25`、`2025-06-18`；请求其他版本时返回 `2025-06-18`。

- [ ] **Step 1: 写失败测试**

`tests/mcp/protocol.test.js`：

```js
test('initialize 回显支持版本并声明 tools 能力', async () => {
  const lines = [];
  const server = createMcpServer({ tools: [], version: '1.11.0', output: { write: (line) => lines.push(JSON.parse(line)) } });
  await server.handleMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 't', version: '1' } } });
  assert.equal(lines[0].result.protocolVersion, '2025-11-25');
  assert.deepEqual(lines[0].result.capabilities, { tools: { listChanged: false } });
  assert.deepEqual(lines[0].result.serverInfo, { name: 'worktodo', version: '1.11.0' });
});

test('不支持的协议版本回退到 2025-06-18', async () => { /* 同上，请求 '2026-07-28' */ });

test('未知方法返回 -32601', async () => { /* method: 'nope' → lines[0].error.code === -32601 */ });

test('tools/call 参数形状错误返回 -32602', async () => {
  // params: { name: 42 } → -32602；params: { name: 'x', arguments: [] } → -32602
});

test('工具执行失败使用 isError 而不是 JSON-RPC error', async () => {
  // tool.handler 抛 ValidationError → result.isError === true，error 不存在
});

test('工具返回 isError 时原样透传', async () => {
  // handler 返回 { text: '冲突', structuredContent: {...}, isError: true }
});

test('协议层内部异常返回 -32603', async () => {
  // tools 数组含损坏项（name 缺失）→ tools/list 抛错 → -32603
});
```

`tests/mcp/server.test.js`：用 `PassThrough` 作为 input/output，`startMcpServer({ dataDir: tmp, input, output })`，写入 initialize 与 tools/list 两行，断言输出两行合法 JSON。

`tests/mcp/stdio.test.js`：spawn `node mcp/main.js --data-dir <tmp>` 与 `node cli/main.js mcp --data-dir <tmp>`，各写 initialize + tools/list，断言 stdout 恰好两行 JSON、无 `undefined`、进程 EOF 后退出 0。

- [ ] **Step 2: 运行确认失败**

Run: `node --test "tests/mcp/*.test.js"`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现协议**

`mcp/protocol.js`：

```js
const SUPPORTED = ['2025-11-25', '2025-06-18'];

export function createMcpServer({ tools, version, output, log = () => {} }) {
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  let initialized = false;

  function send(message) { output.write(`${JSON.stringify(message)}\n`); }
  function ok(id, result) { send({ jsonrpc: '2.0', id, result }); }
  function fail(id, code, message) { send({ jsonrpc: '2.0', id, error: { code, message } }); }

  return {
    async handleMessage(message) {
      if (message?.jsonrpc !== '2.0' || typeof message.method !== 'string') {
        fail(message?.id ?? null, -32600, '无效请求');
        return;
      }
      const { id, method, params } = message;
      try {
        if (method === 'initialize') {
          initialized = true;
          const requested = params?.protocolVersion;
          ok(id, {
            protocolVersion: SUPPORTED.includes(requested) ? requested : '2025-06-18',
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: 'worktodo', version },
          });
          return;
        }
        if (method === 'notifications/initialized') return;
        if (method === 'ping') { ok(id, {}); return; }
        if (!initialized) { fail(id, -32002, '尚未初始化'); return; }
        if (method === 'tools/list') {
          ok(id, { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) });
          return;
        }
        if (method === 'tools/call') {
          if (typeof params?.name !== 'string') { fail(id, -32602, 'params.name 必须是字符串'); return; }
          if (params.arguments !== undefined && (params.arguments === null || typeof params.arguments !== 'object' || Array.isArray(params.arguments))) {
            fail(id, -32602, 'params.arguments 必须是对象'); return;
          }
          const tool = byName.get(params.name);
          if (tool === undefined) { fail(id, -32602, `未知工具：${params.name}`); return; }
          try {
            const result = await tool.handler(params.arguments ?? {});
            ok(id, {
              content: [{ type: 'text', text: result.text }],
              ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
              ...(result.isError === true ? { isError: true } : {}),
            });
          } catch (error) {
            log(`工具 ${params.name} 执行失败：${error?.message ?? error}`);
            ok(id, { content: [{ type: 'text', text: error?.message ?? '工具执行失败' }], isError: true });
          }
          return;
        }
        fail(id, -32601, `未知方法：${method}`);
      } catch (error) {
        log(`协议处理失败：${error?.message ?? error}`);
        fail(id ?? null, -32603, '内部错误');
      }
    },
  };
}
```

`mcp/main.js`：

```js
import { createInterface } from 'node:readline';
import { createCliContext } from '../cli/context.js';
import { isMainModule } from '../server/runtime/is-main-module.js';
import { readPackageVersion } from '../server/runtime/version.js';
import { createMcpServer } from './protocol.js';
import { createTools } from './tools.js';

export async function startMcpServer({
  dataDir,
  version = readPackageVersion(),
  input = process.stdin,
  output = process.stdout,
  log = (line) => process.stderr.write(`${line}\n`),
} = {}) {
  const context = await createCliContext({ dataDir });
  const server = createMcpServer({ tools: createTools({ services: context }), version, output, log });
  const lines = createInterface({ input, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (line.trim() === '') continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        output.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: '解析错误' } })}\n`);
        continue;
      }
      await server.handleMessage(message);
    }
  } finally {
    lines.close();
    context.close();
  }
}

if (isMainModule(import.meta.url)) {
  const index = process.argv.indexOf('--data-dir');
  const dataDir = index === -1 ? undefined : process.argv[index + 1];
  startMcpServer({ dataDir }).catch((error) => {
    process.stderr.write(`${error?.message ?? error}\n`);
    process.exitCode = 1;
  });
}
```

`server/runtime/version.js`：

```js
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export function readPackageVersion() {
  const file = fileURLToPath(new URL('../../package.json', import.meta.url));
  return JSON.parse(readFileSync(file, 'utf8')).version;
}
```

`mcp/tools.js`（Task 8/9 扩展）：

```js
export function createTools({ services }) {
  void services;
  return [];
}
```

`cli/commands/mcp.js`：

```js
export async function mcpCommand(parsed) {
  const { startMcpServer } = await import('../../mcp/main.js');
  return startMcpServer({ dataDir: parsed.options['data-dir'] });
}
```

`cli/main.js`：
- `context = ['serve', 'mcp'].includes(parsed.command) ? undefined : await createCliContext(...)`。
- `if (parsed.command !== 'mcp') printResult(result, parsed.options.json === true, io);`。

`cli/commands/index.js` 注册 `mcp: mcpCommand`；`package.json` 增加 `"mcp": "node mcp/main.js"`。

- [ ] **Step 4: 运行测试**

Run: `node --test "tests/mcp/*.test.js"`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add mcp cli/commands/mcp.js cli/commands/index.js cli/main.js package.json server/runtime/version.js tests/mcp
git commit -m "新增：MCP stdio 协议核心"
```

---

### Task 8: MCP 查询工具

**Files:**
- Create: `mcp/tools/query.js`
- Modify: `mcp/tools.js`、`mcp/main.js`
- Modify: `cli/context.js`（补 `statistics`、`summaryService`）
- Test: `tests/mcp/query-tools.test.js`

**Interfaces:**
- 工具：`list_today`、`list_inbox`、`list_week`、`list_completed`、`search_tasks`、`get_task`、`list_subtasks`、`list_categories`、`list_tags`、`get_summary`。
- 每个工具返回 `{ text, structuredContent }`；`text` 是简短中文摘要，`structuredContent` 是完整数据。

- [ ] **Step 1: 写失败测试**

`tests/mcp/query-tools.test.js`（临时数据目录 + `createCliContext`）：
- `list_today` 只含今天任务，`structuredContent.date` 为本地今天；
- `list_inbox` 只含收集箱；
- `search_tasks` 命中标题并忽略回收站；
- `get_task` 不存在时 `isError: true`；
- `list_subtasks` 只返回指定父任务的子任务；
- `get_summary` 的 `week` 与 `month` 分别返回范围文本与统计。

- [ ] **Step 2: 补 CLI context**

`cli/context.js`：导入 `StatisticsService` 与 `SummaryService`，构造 `const statistics = new StatisticsService(repositories.tasks);` 与 `const query = new TaskQueryService(repositories.tasks);`，返回对象加入 `statistics`、`summaryService: new SummaryService({ statistics, query })`。不要新增 `services` 包装键。

- [ ] **Step 3: 实现查询工具**

`mcp/tools/query.js` 导出 `createQueryTools({ services })`。映射：

| 工具 | 调用 | 结果 |
|---|---|---|
| `list_today` | `services.query.today(date)` | `{ date, tasks }` |
| `list_inbox` | `services.query.inbox()` | `{ tasks }` |
| `list_week` | `services.query.week(date)` | `{ startDate, endDate, tasks }` |
| `list_completed` | `services.query.completed({ completedFrom, completedTo })` | `{ from, to, tasks }` |
| `search_tasks` | `services.query.search({ text: query })` | `{ query, tasks }` |
| `get_task` | `services.taskService.getTask(id)`；不存在抛 `ValidationError` | `{ task }` |
| `list_subtasks` | `services.query.subtasksByParent([parentId])` 后取 `get(parentId) ?? []` | `{ parentId, tasks }` |
| `list_categories` | `services.taskService.listCategories()` | `{ categories }` |
| `list_tags` | `services.tagService.list()` | `{ tags }` |
| `get_summary` | `services.summaryService.weekly(date)` / `.monthly(date)` | 摘要对象原样 |

`date` 缺省用 `toLocalDate(new Date())`；`list_completed` 的 `from`/`to` 缺省为本月首日与今天。`text` 示例：`今天（2026-12-04）有 3 个任务`、`本周完成 5 个任务`。

`mcp/tools.js` 改为：

```js
import { createQueryTools } from './tools/query.js';

export function createTools({ services }) {
  return createQueryTools({ services });
}
```

- [ ] **Step 4: 运行测试**

Run: `node --test tests/mcp/query-tools.test.js`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add mcp/tools.js mcp/tools/query.js cli/context.js tests/mcp/query-tools.test.js
git commit -m "新增：MCP 查询工具"
```

---

### Task 9: MCP 写入工具

**Files:**
- Create: `mcp/tools/write.js`
- Modify: `mcp/tools.js`
- Test: `tests/mcp/write-tools.test.js`

**Interfaces:**
- 工具：`create_task`、`update_task`、`start_task`、`complete_task`、`cancel_task`、`trash_task`、`restore_task`、`untrash_task`、`postpone_task`、`create_category`、`create_tag`。
- `update_task` 缺少或非整数 `expectedRevision` → `isError: true`。
- 冲突 → `isError: true`，文本含「已被其他编辑更新」，`structuredContent` 含最新任务与 `revision`。
- 父任务有未完成子任务（`complete_task`）或已完成子任务（`restore_task`）且未传 `force` → `isError: true` 并提示 `force`。

- [ ] **Step 1: 写失败测试**

覆盖：
- `create_task` 的 `date` 缺省今天，`"inbox"` 与 `null` 为收集箱，`category`/`tags` 按名称解析；
- `update_task` 不带 revision → `isError`；带旧 revision → `isError` 且 `structuredContent.revision` 为最新；
- `update_task` 改 `date/category/tags` 生效；
- `complete_task` 不传 revision 也成功；重复任务完成后生成下一实例；
- `restore_task` 父任务不带 `force` → `isError`，带 `force` 成功；
- `create_tag` 重名时返回现有 `ConstraintError` 文本；`create_category` 服务层允许重名（`categories` 表无名称唯一约束），测试按服务层实际行为断言，不额外加约束。

- [ ] **Step 2: 实现**

`mcp/tools/write.js` 导出 `createWriteTools({ services })`。辅助：

```js
async function revisionOf(services, id, expectedRevision) {
  if (expectedRevision !== undefined) {
    if (!Number.isInteger(expectedRevision)) throw new ValidationError('expectedRevision 必须是非负整数');
    return expectedRevision;
  }
  return (await services.taskService.getTask(id)).revision;
}

function toChanges(input, categories, tags) {
  const changes = {};
  for (const key of ['title', 'description', 'priority', 'startTime', 'dueTime', 'starred']) {
    if (input[key] !== undefined) changes[key] = input[key];
  }
  if (input.date !== undefined) changes.scheduledDate = resolveDateOption(input.date);
  if (input.category !== undefined) changes.categoryId = resolveCategoryId(categories, input.category);
  if (input.tags !== undefined) changes.tagIds = resolveTagIds(tags, input.tags);
  return changes;
}

function createRunner(services) {
  return async function runTool(id, fn) {
    try {
      return await fn();
    } catch (error) {
      if (error?.name !== 'ConflictError') throw error;
      const task = await services.taskService.getTask(id);
      return {
        text: `任务已被其他编辑更新，最新 revision 是 ${task.revision}，请重新读取后再试。`,
        structuredContent: { task, revision: task.revision },
        isError: true,
      };
    }
  };
}
```

工具行为：
- `create_task`：`taskService.create({ title, scheduledDate, startTime, dueTime, priority, categoryId, tagIds, description })`。
- `update_task`：`expectedRevision` 必须为整数；`taskService.edit(id, changes, expectedRevision)`。
- `start_task`/`cancel_task`/`trash_task`/`untrash_task`：`revisionOf` 后调用对应方法。
- `complete_task`：`revisionOf` 后 `recurringService.complete(id, revision, { force })`。
- `restore_task`：`revisionOf` 后 `subtaskService.restoreParent(id, revision, { force })`。
- `postpone_task`：`revisionOf` 后 `taskService.postpone(id, date, revision)`。
- `create_category`：`taskService.createCategory(name)`；`create_tag`：`tagService.create(name)`。

`mcp/tools.js` 改为 `[...createQueryTools({ services }), ...createWriteTools({ services })]`。

- [ ] **Step 3: 运行测试**

Run: `node --test tests/mcp/write-tools.test.js tests/mcp/protocol.test.js`
Expected: PASS。

- [ ] **Step 4: 提交**

```bash
git add mcp/tools/write.js mcp/tools.js tests/mcp/write-tools.test.js
git commit -m "新增：MCP 写入工具与冲突语义"
```

---

### Task 10: 文档、版本与打包

**Files:**
- Modify: `AGENTS.md`、`README.md`、`CONTEXT.md`、`docs/adr/0002-multi-runtime-architecture.md`、`docs/releases.md`
- Modify: `manifest.json`、`package.json`、`package-lock.json`（版本 1.11.0）
- Modify: `server/app.js`、`cli/context.js`（版本改为 `readPackageVersion()`）
- Modify: `tests/cli/cli-foundation.test.js`（移除硬编码 1.10.0）
- Modify: `scripts/verify-server-package.mjs`（`required` 增加 `'mcp/main.js'`）

- [ ] **Step 1: 版本升级**

`manifest.json`、`package.json`、`package-lock.json` 根包版本改为 `1.11.0`。先执行 `grep -rn "1\.10\.0" src server cli mcp tests scripts`，把所有硬编码同步为 1.11.0；`server/app.js` 的默认版本与 `cli/context.js` 的 `appVersion` 改为调用 `readPackageVersion()`（从 `server/runtime/version.js` 导入），之后升版只改 `package.json`/`manifest.json`。`tests/cli/cli-foundation.test.js:278` 的 `'1.10.0'` 改为读取 `package.json` 的 `version` 后比较。

- [ ] **Step 2: 文档**

- README 增加 MCP 注册：

```bash
claude mcp add worktodo -- node /path/to/worktodo/mcp/main.js
```

并说明 `npm run mcp`、工具清单、冲突与 `force` 语义、stdout 只输出协议的约束。
- README/AGENTS 删除“MCP 规划中”的表述，改为已实现；保留 UOS/ARM64 验证提醒。
- README 增加 Web 端说明：周/月/工作记录/资料页、文件副本、Web 导入导出、服务器运行时可导入。
- CONTEXT.md：MCP 与 CLI 一样直连 SQLite，不经 HTTP。
- ADR-0002 补记 P2/P3 落地（Web 备份端点与事务、目录备份、MCP 协议版本与工具）。
- `docs/releases.md` 追加 `1.11.0` 记录（版本号、变更摘要、测试结果、包文件名），并注明 GitHub Release 待用户确认后创建。

- [ ] **Step 3: 打包**

`scripts/package-server.mjs` 根目录列表已包含 `mcp`，无需改动；`scripts/verify-server-package.mjs` 的 `required` 增加 `'mcp/main.js'`。

- [ ] **Step 4: 运行**

Run: `npm run package && npm run verify:package && npm run package:server && npm run verify:package:server`
Expected: PASS，服务器包包含 `mcp/main.js`，扩展包只含 `manifest.json` 与 `src/`。

- [ ] **Step 5: 提交**

```bash
git add AGENTS.md README.md CONTEXT.md docs/adr/0002-multi-runtime-architecture.md docs/releases.md manifest.json package.json package-lock.json server/app.js cli/context.js tests/cli/cli-foundation.test.js scripts/verify-server-package.mjs
git commit -m "文档：多运行时 P2/P3 使用说明与版本 1.11.0"
```

---

### Task 11: 全量验收

**Files:** 无新增；根据失败修复。

- [ ] **Step 1: 全量测试**

Run: `npm test`
Expected: 单元、扩展共享 E2E、扩展冲突 E2E、Web E2E 全部通过。

- [ ] **Step 2: 质量门禁**

Run: `npm run check:quality`
Expected: 通过（覆盖率阈值不下调）。

- [ ] **Step 3: 包校验**

Run: `npm run package && npm run verify:package && npm run package:server && npm run verify:package:server`
Expected: 通过。

- [ ] **Step 4: 手动冒烟**

- `node server/main.js serve --port 0 --data-dir <tmp>`：打开 Web，走今天/周/月/工作记录/资料页，导出与导入各一次。
- CLI：`add`、`list`、`edit`、`search`、`done`、`export --dir`、`import <dir> --replace`。
- MCP：用 NDJSON 发送 `initialize`、`tools/list`、`create_task`、`list_today`，确认 stdout 只有协议行。
- 按 AGENTS 运行 `npm run preview:edge` 检查扩展仍可加载（若环境无法启动浏览器，记录并跳过）。

- [ ] **Step 5: 提交修复**

```bash
git add -A
git commit -m "测试：完成多运行时 P2/P3 全量验证"
```

- [ ] **Step 6: 合并（需用户明确同意）**

先确认 `git -C D:/Code/WorkTodo rev-parse --abbrev-ref HEAD` 为 `main`，再在该主工作区执行 `git merge --no-ff feature/multi-runtime-p2`，合并后复跑 `npm test`。本计划不自动打 tag 或创建 Release。

---

## Self-Review

- **Spec coverage**：§15.3 的周/月/工作记录/资料/主题/完整设置、上传副本、Web 导入导出、目录备份、批量计数、聚焦刷新与 BroadcastChannel（Task 2-4、6）；§15.4 的 stdio JSON-RPC、initialize、tools、revision/冲突/force、stdout 纯净、`worktodo mcp`（Task 7-9）；§13 的版本与服务器包（Task 10）；§12.2 的资源冲突预览与目录安全（Task 4、6）。
- **占位符**：所有任务给出了文件、接口、测试断言与关键实现；无 TBD。
- **类型一致性**：`countsForTasks()`、`createHttpBackupService`、`createBackupHandler`、`createSerialQueue`、`createMcpServer`、`startMcpServer`、`exportDirectoryBackup`、`importDirectoryBackup`、`readPackageVersion` 在定义与引用处签名一致。
- **Review Focus 对应测试**：备份原子性（Task 4 的 `withTransaction` + serial queue 测试）、批量计数单请求（Task 1 HTTP 测试）、目录双向安全（Task 6 测试）、MCP stdout（Task 7 stdio + `cli mcp` 测试）、MCP revision/force（Task 9 测试）。
