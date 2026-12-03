# WorkTodo P1 多运行时实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不破坏现有扩展的前提下，交付可运行的 SQLite + HTTP Web 工作台 + CLI 的 P1 垂直切片，并用契约、单元、集成与 E2E 测试锁定行为。

**Architecture:** 仓储端口 + 四种适配器（IndexedDB、InMemory、SQLite、HTTP）。服务器、CLI 共享 `src/domain` 与 `src/services`；Web 复用 Dashboard 视图，通过 HTTP 适配器访问同一 SQLite 文件。扩展保持离线 IndexedDB，不变更权限。

**Tech Stack:** Node.js 24 LTS、`node:sqlite`、`node:http`、原生 HTML/CSS/ESM、Playwright 1.55、`node:test`。

**Spec:** `docs/superpowers/specs/2026-12-03-worktodo-multi-runtime-design.md`

## Global Constraints

- 服务器/CLI/MCP 要求 Node.js `>=24`；运行时零第三方依赖。
- 扩展仍是 Manifest V3，`permissions` 只能是 `["storage"]`，不得新增 host permissions。
- 扩展包只允许 `manifest.json` 与 `src/`；服务端代码只能放 `server/`、`cli/`、`mcp/`。
- HTTP 只绑定回环地址；启动生成随机 token；校验 `Host`、`Origin`、`Content-Type`。
- 严格 CSP：`default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`。
- 所有核心流程支持离线（扩展）、键盘操作和非颜色化状态表达。
- Git commit message 使用中文，格式 `类型：变更内容`。
- 每个任务结束前运行该任务列出的测试；不要以单独 E2E 分组替代 `npm test`。

## Review Focus

1. **旧版 v2 重复模板缺少 `scheduledDate`/`recurrence`**：导入必须成功，不能因 SQLite NOT NULL 列失败。
2. **并发编辑同一任务**：过期 `revision` 必须返回 `ConflictError`，不得静默覆盖或写坏事件/索引。
3. **目录备份中的恶意资源 ID**：`../`、分隔符、非法字符必须被拒绝，路径不得逃出 `blobs/`。
4. **跨源/无 token/超大/非 JSON 的 HTTP 请求**：必须返回 4xx，且不回显任务内容或 SQL。
5. **Web 隐藏路由与不支持的能力**：直接访问 `#/week`、`#/history` 或打开设置页不得白屏、404 或报未定义函数。

---

## 文件结构

```
src/data/contracts.js                  端口清单、HTTP 白名单、可空/void 方法表
src/data/http-repository.js            浏览器侧 HTTP 适配器
src/dashboard/index.js                 运行时探测与动态入口
src/dashboard/app.js                   共享 DOM 装配、路由、快速新增、Toast、设置能力
src/dashboard/main-extension.js        扩展依赖装配
src/web/main.js                        Web 依赖装配
server/storage/sqlite/connection.js    连接、PRAGMA、事务作用域、锁
server/storage/sqlite/schema.js        schema SQL 与 SERVER_SCHEMA_VERSION
server/storage/sqlite/migrations.js    迁移与迁移前快照
server/storage/sqlite/mappers.js       任务/资料对象与行互转
server/storage/sqlite/task-repository.js
server/storage/sqlite/tag-repository.js
server/storage/sqlite/template-repository.js
server/storage/sqlite/resource-repository.js
server/storage/sqlite/settings-repository.js
server/storage/sqlite/index.js         createSqliteRepositories
server/http/server.js                  HTTP 路由、静态资源、安全头
server/http/command.js                 仓储指令白名单与事件工厂
server/http/errors.js                  错误映射
server/app.js                          组装 services + SQLite + HTTP
server/main.js                         serve 入口
cli/main.js                            参数解析与命令分发
cli/args.js                            参数解析
cli/output.js                          人类可读与 JSON 输出
cli/context.js                         数据目录、数据库、服务装配
cli/commands/*.js                      每个命令一个处理函数
scripts/package-server.mjs             服务器包
scripts/verify-server-package.mjs      服务器包校验
tests/contract/repository-suite.js     四实现共享契约
tests/server/*.test.js                 SQLite/HTTP 测试
tests/cli/*.test.js                    CLI 测试
tests/e2e-web/*.spec.js                Web E2E
```

## 执行波次

- **Wave 1（可并行）**：Task 1 环境/版本、Task 2 InMemory 替身、Task 3 搜索归一化、Task 4 内联样式。
- **Wave 2**：Task 5 Dashboard 抽取（依赖 4）、Task 6 契约套件（依赖 2）。
- **Wave 3**：Task 7 SQLite 基础（依赖 6）。
- **Wave 4（可并行）**：Task 8/9/10/11 SQLite 仓储（依赖 7）。
- **Wave 5**：Task 12 HTTP 核心、Task 17 CLI 基础（可并行）。
- **Wave 6**：Task 13 HTTP 指令、Task 18 CLI 命令（依赖 8-12/17）。
- **Wave 7**：Task 14 HTTP 适配器（依赖 13）、Task 19 CLI 导入导出（依赖 12/17）。
- **Wave 8**：Task 15 Web 装配（依赖 5/14）、Task 16 Web E2E（依赖 15）。
- **Wave 9**：Task 20 打包与文档、Task 21 全量验证与合并。

---

### Task 1: Node 24、版本对齐与脚本门禁

**Files:**
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `.github/workflows/quality.yml`
- Modify: `README.md`
- Modify: `scripts/check-syntax.mjs`
- Modify: `scripts/verify-package.mjs`
- Test: `tests/scripts/check-syntax.test.js`

**Interfaces:**
- Produces: `package.json` 版本 `1.10.0`、`engines.node >=24`、`bin.worktodo`、后续任务使用的 npm scripts。

- [ ] **Step 1: 写版本对齐的失败测试**

在 `tests/scripts/check-syntax.test.js` 末尾追加：

```js
import { readFile } from 'node:fs/promises';
import path from 'node:path';

test('package.json 与 manifest.json 版本一致且要求 Node 24', async () => {
  const root = path.resolve(import.meta.dirname, '../..');
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
  assert.equal(pkg.version, manifest.version);
  assert.match(pkg.engines.node, />=\s*24/);
  assert.equal(pkg.bin.worktodo, 'cli/main.js');
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/scripts/check-syntax.test.js`
Expected: FAIL，`pkg.version` 为 `0.1.0`，`engines.node` 为 `>=20`，`bin` 未定义。

- [ ] **Step 3: 更新 package.json**

```json
{
  "name": "worktodo",
  "version": "1.10.0",
  "private": true,
  "type": "module",
  "engines": { "node": ">=24" },
  "bin": { "worktodo": "cli/main.js" },
  "scripts": {
    "package": "node scripts/package.mjs",
    "package:server": "node scripts/package-server.mjs",
    "verify:package": "node scripts/verify-package.mjs",
    "verify:package:server": "node scripts/verify-server-package.mjs",
    "check:syntax": "node scripts/check-syntax.mjs",
    "test:unit": "node --test",
    "test:coverage": "node --test --experimental-test-coverage --test-coverage-lines=75 --test-coverage-branches=80 --test-coverage-functions=80",
    "check:quality": "npm run check:syntax && npm run test:coverage",
    "test:e2e:shared": "playwright test --grep-invert \"两个 Dashboard 同时编辑同一 revision 时显示冲突并提供恢复|并发冲突时冲突面板可见且焦点落在载入最新版本\"",
    "test:e2e:conflict": "playwright test --grep \"两个 Dashboard 同时编辑同一 revision 时显示冲突并提供恢复|并发冲突时冲突面板可见且焦点落在载入最新版本\" --workers=1",
    "test:e2e:web": "playwright test --config playwright.web.config.js",
    "test:e2e": "npm run test:e2e:shared && npm run test:e2e:conflict && npm run test:e2e:web",
    "test": "npm run test:unit && npm run test:e2e",
    "serve": "node server/main.js serve",
    "cli": "node cli/main.js",
    "preview:edge": "node scripts/preview-edge.mjs"
  },
  "devDependencies": { "@playwright/test": "1.55.0" }
}
```

- [ ] **Step 4: 更新锁文件根版本**

Run: `npm install --package-lock-only --ignore-scripts`
Expected: `package-lock.json` 顶层 `version` 与 `packages[""].version` 变为 `1.10.0`。

- [ ] **Step 5: 更新 CI 与 README**

`.github/workflows/quality.yml`：

```yaml
      - name: Use Node.js 24
        uses: actions/setup-node@v4
        with:
          node-version: 24
          cache: npm
```

`README.md` 第 5 行改为：

```markdown
开发期与服务器/CLI 需要 Node.js 24+；扩展最终用户不需要安装 Node.js 或 Playwright。
```

- [ ] **Step 6: 扩展语法检查范围**

`scripts/check-syntax.mjs` 的自执行块改为：

```js
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === scriptPath) {
  const repoRoot = path.resolve(path.dirname(scriptPath), '..');
  const roots = ['src', 'server', 'cli', 'mcp']
    .map((name) => path.join(repoRoot, name));
  const files = [];
  for (const root of roots) {
    try {
      files.push(...await collectJavaScriptFiles(root));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  const failures = checkSyntax(files);
  if (failures.length > 0) {
    console.error(`语法检查失败：${failures.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log(`语法检查通过：${files.length} 个 JavaScript 文件`);
  }
}
```

- [ ] **Step 7: 校验扩展包版本与 Node 代码隔离**

`scripts/verify-package.mjs` 在读取 manifest 后追加：

```js
const packageJson = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'));
if (packageJson.version !== manifest.version) {
  throw new Error(`package.json version ${packageJson.version} does not match manifest ${manifest.version}.`);
}
```

在 ZIP allowlist 校验之后追加：

```js
const forbiddenEntry = entries.find(({ name }) => /^(server|cli|mcp)\//.test(name));
if (forbiddenEntry !== undefined) {
  throw new Error(`扩展包不能包含 Node 运行时目录：${forbiddenEntry.name}`);
}
const sourceEntries = await readdir(path.join(repoRoot, 'src'), { recursive: true });
for (const name of sourceEntries.filter((file) => file.endsWith('.js'))) {
  const text = await readFile(path.join(repoRoot, 'src', name), 'utf8');
  if (text.includes('node:sqlite')) {
    throw new Error(`扩展源码不能引用 node:sqlite：src/${name}`);
  }
}
```

文件顶部补充 `import { readdir } from 'node:fs/promises';`。

- [ ] **Step 8: 运行验证**

Run: `node --test tests/scripts/check-syntax.test.js && npm run check:syntax && npm run package && npm run verify:package`
Expected: 全部通过；扩展包仍只包含 `manifest.json` 与 `src/`。

- [ ] **Step 9: 提交**

```bash
git add package.json package-lock.json .github/workflows/quality.yml README.md scripts/check-syntax.mjs scripts/verify-package.mjs tests/scripts/check-syntax.test.js
git commit -m "构建：升级 Node 24 并对齐发布版本"
```

---

### Task 2: InMemory 仓储契约修正与资源替身

**Files:**
- Modify: `tests/helpers/fakes.js`
- Test: `tests/data/fakes-contract.test.js`（新建）

**Interfaces:**
- Produces: `InMemoryTaskRepository`、`InMemoryTagRepository`、`InMemoryRecurringTemplateRepository`、`InMemoryResourceRepository` 与真实仓储一致的排序、唯一约束和资料形状。

- [ ] **Step 1: 写失败测试**

新建 `tests/data/fakes-contract.test.js`：

```js
import assert from 'node:assert/strict';
import test from 'node:test';

import { createTask } from '../../src/domain/task.js';
import {
  InMemoryRecurringTemplateRepository,
  InMemoryResourceRepository,
  InMemoryTagRepository,
  InMemoryTaskRepository,
} from '../helpers/fakes.js';

const NOW = '2026-12-03T08:00:00.000Z';
const TEMPLATE = (id, title) => ({
  id, active: true, title,
  scheduledDate: '2026-12-03',
  recurrence: { frequency: 'daily', interval: 1 },
  createdAt: NOW,
  updatedAt: NOW,
});

test('listByParent 按 id 升序，标签与模板按 id 升序', async () => {
  const parent = createTask({ title: '父任务' }, NOW, 'p');
  const later = { ...createTask({ title: '后建' }, NOW, 'z'), parentId: 'p' };
  const earlier = { ...createTask({ title: '先建' }, NOW, 'a'), parentId: 'p' };
  const tasks = new InMemoryTaskRepository([parent, later, earlier]);
  assert.deepEqual((await tasks.listByParent('p')).map((task) => task.id), ['a', 'z']);

  const tags = new InMemoryTagRepository([
    { id: 'z', name: '后', createdAt: NOW, updatedAt: NOW },
    { id: 'a', name: '先', createdAt: NOW, updatedAt: NOW },
  ]);
  assert.deepEqual((await tags.list()).map((tag) => tag.id), ['a', 'z']);

  const templates = new InMemoryRecurringTemplateRepository([
    TEMPLATE('z', '后'),
    TEMPLATE('a', '先'),
  ]);
  assert.deepEqual((await templates.list()).map((item) => item.id), ['a', 'z']);
});

test('重复标签名与重复模板抛 ConstraintError', async () => {
  const tags = new InMemoryTagRepository([{ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW }]);
  await assert.rejects(
    () => tags.create({ id: 't2', name: '客户', createdAt: NOW, updatedAt: NOW }),
    (error) => error.name === 'ConstraintError',
  );

  const templates = new InMemoryRecurringTemplateRepository([TEMPLATE('r1', '周报')]);
  await assert.rejects(
    () => templates.createWithTask(
      TEMPLATE('r1', '周报'),
      createTask({ title: '周报' }, NOW, 'x'),
      { id: 'e1', taskId: 'x', type: 'CREATE', occurredAt: NOW, detail: null },
    ),
    (error) => error.name === 'ConstraintError',
  );
});

test('未绑定任务仓储时 deleteAndDetach 使用自带任务表', async () => {
  const tags = new InMemoryTagRepository(
    [{ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW }],
    { tasks: [createTask({ title: '客户', tagIds: ['tag1'] }, NOW, 't1')] },
  );
  await tags.deleteAndDetach('tag1', {
    updatedAt: NOW,
    createEvent: (task) => ({ id: `d-${task.id}`, taskId: task.id, type: 'EDIT', occurredAt: NOW, detail: null }),
  });
  assert.deepEqual((await tags.getTask('t1')).tagIds, []);
  assert.equal(await tags.get('tag1'), undefined);
});

test('InMemoryResourceRepository 保持 metadata、排序和副本形状', async () => {
  const repository = new InMemoryResourceRepository();
  await repository.create({
    id: 'r1', type: 'snippet', title: 'A', note: '', url: null, fileName: null,
    mimeType: null, size: null, content: 'a', storageMode: 'copy', revision: 0,
    createdAt: NOW, updatedAt: '2026-12-03T08:00:00.000Z', blob: new Blob(['a']),
    copyIncluded: false,
  });
  const metadata = await repository.get('r1');
  assert.equal(metadata.blob, null);
  assert.equal(metadata.copyIncluded, false);
  const withBlob = await repository.get('r1', { includeBlob: true });
  assert.ok(withBlob.blob instanceof Blob);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/data/fakes-contract.test.js`
Expected: FAIL（`InMemoryResourceRepository` 未导出、排序不符、错误类型不符）。

- [ ] **Step 3: 修正排序与错误类型**

在 `tests/helpers/fakes.js`：

```js
// InMemoryTaskRepository.listByParent
return taskResults(
  [...this.#tasks.values()].filter((task) => task.parentId === parentId),
  criteria,
  compareById,
);
```

`InMemoryTagRepository.#assertUniqueName`：

```js
const error = new Error('标签名称已存在');
error.name = 'ConstraintError';
throw error;
```

`InMemoryRecurringTemplateRepository.createWithTask`：

```js
if (this.#templates.has(template.id)) {
  const error = new Error(`重复模板 ${template.id} 已存在`);
  error.name = 'ConstraintError';
  throw error;
}
```

`InMemoryTagRepository.list` 与 `InMemoryRecurringTemplateRepository.list` 改为：

```js
return clone([...this.#tags.values()].sort(compareById));
return clone([...this.#templates.values()].sort(compareById));
```

`InMemoryTagRepository` 还必须能绑定同一个任务仓储，否则契约套件里删除标签不会影响 `tasks`（新增 `#taskRepository` 私有字段）：

```js
constructor(tags = [], { tasks = [], events = [], taskRepository = null } = {}) {
  this.#tags = new Map(tags.map((tag) => [tag.id, prepareTag(tag)]));
  this.#tasks = new Map(tasks.map((task) => [task.id, prepareTask(task)]));
  this.#events = events.map((event) => createTaskEvent(event));
  this.#taskRepository = taskRepository;
}

async deleteAndDetach(id, options) {
  if (this.#taskRepository !== null) {
    if (!this.#tags.has(id)) throw new ValidationError(`标签 ${id} 不存在`);
    if (typeof options?.createEvent !== 'function') throw new ValidationError('删除标签需要事件创建函数');
    const snapshot = await this.#taskRepository.exportAll();
    try {
      const affected = (await this.#taskRepository.list())
        .filter((task) => task.tagIds.includes(id));
      for (const current of affected) {
        const task = prepareTask({
          ...current,
          tagIds: current.tagIds.filter((tagId) => tagId !== id),
          updatedAt: options.updatedAt,
          revision: current.revision + 1,
        });
        await this.#taskRepository.update(task, current.revision, prepareEvent(task.id, options.createEvent(task)));
      }
      this.#tags.delete(id);
      return;
    } catch (error) {
      await this.#taskRepository.replaceAll(snapshot);
      throw error;
    }
  }
  if (!this.#tags.has(id)) throw new ValidationError(`标签 ${id} 不存在`);
  if (typeof options?.createEvent !== 'function') {
    throw new ValidationError('删除标签需要事件创建函数');
  }
  const snapshot = {
    tags: new Map([...this.#tags].map(([tagId, tag]) => [tagId, clone(tag)])),
    tasks: new Map([...this.#tasks].map(([taskId, task]) => [taskId, clone(task)])),
    events: clone(this.#events),
  };
  try {
    const affected = [...this.#tasks.values()]
      .filter((task) => task.tagIds.includes(id))
      .map((current) => {
        const task = prepareTask({
          ...current,
          tagIds: current.tagIds.filter((tagId) => tagId !== id),
          updatedAt: options.updatedAt,
          revision: current.revision + 1,
        });
        return { task, event: prepareEvent(task.id, options.createEvent(task)) };
      });
    for (const item of affected) {
      this.#tasks.set(item.task.id, item.task);
      this.#addEvent(item.event);
      if (this.#nextDeleteAndDetachFailure !== null) {
        const { error, afterFirstWrite } = this.#nextDeleteAndDetachFailure;
        this.#nextDeleteAndDetachFailure = null;
        afterFirstWrite?.(clone({
          tags: [...this.#tags.values()],
          tasks: [...this.#tasks.values()],
          events: this.#events,
        }));
        throw error;
      }
    }
    this.#tags.delete(id);
  } catch (error) {
    this.#tags = snapshot.tags;
    this.#tasks = snapshot.tasks;
    this.#events = snapshot.events;
    throw error;
  }
}
```

保留原有 `#nextDeleteAndDetachFailure = null` 字段与 `failNextDeleteAndDetach(error, afterFirstWrite = null)` 方法；上面未绑定 `taskRepository` 的分支就是原有数组实现，`tests/services/tag-service.test.js` 中依赖 `failNextDeleteAndDetach` 的回滚用例必须继续通过。构造签名改为选项对象后，仓库内没有 `new InMemoryTagRepository(tags, tasks, events)` 的两段式调用点，无需兼容旧位置参数。

- [ ] **Step 4: 增加 InMemoryResourceRepository**

```js
export class InMemoryResourceRepository {
  #resources = new Map();
  #relations = new Map();

  #relationKey(taskId, resourceId) { return `${taskId}:${resourceId}`; }

  #metadata(resource) {
    const copy = clone(resource);
    copy.blob = null;
    copy.copyIncluded = resource.storageMode === 'copy' ? false : null;
    return copy;
  }

  async create(resource) {
    if (this.#resources.has(resource.id)) {
      const error = new Error(`资料 ${resource.id} 已存在`);
      error.name = 'ConstraintError';
      throw error;
    }
    this.#resources.set(resource.id, clone(resource));
    return clone(resource);
  }

  async get(id, { includeBlob = false } = {}) {
    const resource = this.#resources.get(id);
    if (resource === undefined) return undefined;
    if (!includeBlob) return clone(this.#metadata(resource));
    return clone(resource);
  }

  async update(resource, expectedRevision = resource.revision - 1) {
    const current = this.#resources.get(resource.id);
    if (current === undefined) throw new ValidationError(`资料 ${resource.id} 不存在`);
    if (current.revision !== expectedRevision) throw new ConflictError(resource.id);
    this.#resources.set(resource.id, clone(resource));
    return clone(resource);
  }

  async list({ type = null, text = null, unattachedOnly = false } = {}) {
    const attached = new Set([...this.#relations.values()].map((item) => item.resourceId));
    const normalized = typeof text === 'string' ? text.trim().toLowerCase() : '';
    return [...this.#resources.values()]
      .filter((resource) => type === null || resource.type === type)
      .filter((resource) => !unattachedOnly || !attached.has(resource.id))
      .filter((resource) => normalized.length === 0 || [
        resource.title, resource.note, resource.url, resource.fileName, resource.content,
      ].filter(Boolean).some((value) => value.toLowerCase().includes(normalized)))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || compareById(left, right))
      .map((resource) => clone(this.#metadata(resource)));
  }

  async attachTask(taskId, resourceId) {
    if (!this.#resources.has(resourceId)) throw new ValidationError(`资料 ${resourceId} 不存在`);
    const key = this.#relationKey(taskId, resourceId);
    if (!this.#relations.has(key)) {
      const position = [...this.#relations.values()].filter((item) => item.taskId === taskId).length;
      this.#relations.set(key, { taskId, resourceId, position, createdAt: new Date().toISOString() });
    }
  }

  async detachTask(taskId, resourceId) {
    this.#relations.delete(this.#relationKey(taskId, resourceId));
  }

  async listForTask(taskId) {
    return [...this.#relations.values()]
      .filter((item) => item.taskId === taskId)
      .sort((left, right) => left.position - right.position || compareText(left.resourceId, right.resourceId))
      .map((item) => this.#resources.get(item.resourceId))
      .filter(Boolean)
      .map((resource) => clone(this.#metadata(resource)));
  }

  async listTaskIds(resourceId) {
    return [...this.#relations.values()]
      .filter((item) => item.resourceId === resourceId)
      .sort((left, right) => left.position - right.position || compareText(left.taskId, right.taskId))
      .map((item) => item.taskId);
  }

  async delete(id) {
    if (!this.#resources.has(id)) throw new ValidationError(`资料 ${id} 不存在`);
    this.#resources.delete(id);
    for (const [key, relation] of this.#relations) {
      if (relation.resourceId === id) this.#relations.delete(key);
    }
  }

  async exportAll({ includeBlobs = false } = {}) {
    return clone({
      resources: [...this.#resources.values()]
        .sort(compareById)
        .map((resource) => (includeBlobs ? resource : this.#metadata(resource))),
      taskResources: [...this.#relations.values()].sort((left, right) => (
        compareText(left.taskId, right.taskId) || compareText(left.resourceId, right.resourceId)
      )),
    });
  }

  async replaceAll(snapshot) {
    this.#resources = new Map((snapshot.resources ?? []).map((resource) => [resource.id, clone(resource)]));
    this.#relations = new Map((snapshot.taskResources ?? []).map((relation) => [
      this.#relationKey(relation.taskId, relation.resourceId),
      clone(relation),
    ]));
  }
}
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/data/fakes-contract.test.js`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add tests/helpers/fakes.js tests/data/fakes-contract.test.js
git commit -m "测试：修正内存仓储契约并补齐资料替身"
```

---

### Task 3: 搜索大小写归一化改为确定性实现

**Files:**
- Modify: `src/data/search-index.js:1-7`
- Modify: `src/data/resource-repository.js:102-110`
- Test: `tests/data/search-index.test.js`

**Interfaces:**
- Produces: `normalizeSearchQuery`、`normalizeSearchText` 与资料文本搜索在所有运行时使用 `toLowerCase()`。

- [ ] **Step 1: 追加失败测试**

在 `tests/data/search-index.test.js` 末尾：

```js
test('大小写归一化不依赖系统 locale', () => {
  assert.equal(normalizeSearchQuery('  İSTANBUL  '), 'i̇stanbul');
  assert.equal(normalizeSearchText('I', 'İ'), 'i\ni̇');
});
```

- [ ] **Step 2: 运行确认失败或行为不同**

Run: `node --test tests/data/search-index.test.js`
Expected: 在默认 locale 下可能直接通过（`toLocaleLowerCase` 与 `toLowerCase` 结果相同）；该测试用于锁定归一化结果，不要求先红。仍必须完成 Step 3 的替换。

- [ ] **Step 3: 替换实现**

`src/data/search-index.js`：

```js
export function normalizeSearchQuery(text) {
  return (text ?? '').trim().toLowerCase();
}

export function normalizeSearchText(title, description = '') {
  return `${title ?? ''}\n${description ?? ''}`.toLowerCase();
}
```

`src/data/resource-repository.js` 两处 `toLocaleLowerCase()` 改为 `toLowerCase()`。

- [ ] **Step 4: 运行测试**

Run: `node --test tests/data/search-index.test.js && npm run test:unit`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add src/data/search-index.js src/data/resource-repository.js tests/data/search-index.test.js
git commit -m "修复：统一搜索大小写归一化"
```

---

### Task 4: Dashboard 内联样式重构与静态检查

**Files:**
- Modify: `src/dashboard/empty-state-art.js`
- Modify: `src/dashboard/views/history-view.js`
- Modify: `src/dashboard/index.css`
- Create: `scripts/check-inline-styles.mjs`
- Modify: `package.json`（`check:syntax` 前追加检查）
- Test: `tests/scripts/check-inline-styles.test.js`

**Interfaces:**
- Produces: 渲染模板中不再出现 `style="`；SVG 使用 class，进度条使用 CSS 变量。

- [ ] **Step 1: 写静态检查失败测试**

新建 `tests/scripts/check-inline-styles.test.js`：

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { findInlineStyles } from '../../scripts/check-inline-styles.mjs';

test('dashboard 源码不允许内联 style 属性', async () => {
  const violations = await findInlineStyles('src/dashboard');
  assert.deepEqual(violations, []);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/scripts/check-inline-styles.test.js`
Expected: FAIL，列出 `empty-state-art.js` 与 `history-view.js`。

- [ ] **Step 3: 实现检查脚本**

`scripts/check-inline-styles.mjs`：

```js
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

async function walk(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await walk(entryPath));
    else if (/\.(js|html)$/.test(entry.name)) files.push(entryPath);
  }
  return files;
}

export async function findInlineStyles(root) {
  const files = await walk(root);
  const violations = [];
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    if (/style\s*=\s*["'`]/.test(text)) violations.push(file);
  }
  return violations;
}

if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const violations = await findInlineStyles(path.join(repoRoot, 'src', 'dashboard'));
  if (violations.length > 0) {
    console.error(`发现内联 style：${violations.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('内联样式检查通过');
  }
}
```

- [ ] **Step 4: 重构空状态插画**

`src/dashboard/empty-state-art.js` 顶部：

```js
const SOFT = 'class="art-soft"';
const ACCENT_STROKE = 'class="art-accent-stroke" fill="none" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"';
const ACCENT_FILL = 'class="art-accent-fill"';
```

`src/dashboard/index.css` 追加：

```css
.art-soft { fill: var(--art-fill); }
.art-accent-fill { fill: var(--art-accent); }
.art-accent-stroke { stroke: var(--art-accent); }
```

确认 `--art-fill` 与 `--art-accent` 已在 `src/styles/tokens.css` 或 `index.css` 中定义；若未定义，使用现有 `--line` 与 `--accent`。

- [ ] **Step 5: 重构工作记录进度条**

`history-view.js` 第 37 行：

```js
`<div class="history-day__column"><span data-height="${height}"></span></div>`
```

第 154 行：

```js
`<div class="history-rate__track"><span data-width="${completionPercent}"></span></div>`
```

在渲染完成后设置 CSS 变量（CSSOM 不受 CSP 限制）：

```js
for (const bar of root.querySelectorAll('[data-height]')) {
  bar.style.setProperty('--bar-height', `${bar.dataset.height}%`);
}
for (const bar of root.querySelectorAll('[data-width]')) {
  bar.style.setProperty('--bar-width', `${bar.dataset.width}%`);
}
```

`index.css`：

```css
.history-day__column > span { height: var(--bar-height); }
.history-rate__track > span { width: var(--bar-width); }
```

- [ ] **Step 6: 接入门禁**

`package.json` 的 `check:syntax` 改为：

```json
"check:syntax": "node scripts/check-inline-styles.mjs && node scripts/check-syntax.mjs"
```

- [ ] **Step 7: 运行验证**

Run: `node --test tests/scripts/check-inline-styles.test.js && npm run test:e2e:shared`
Expected: 静态检查通过，扩展 E2E 全绿。

- [ ] **Step 8: 提交**

```bash
git add src/dashboard/empty-state-art.js src/dashboard/views/history-view.js src/dashboard/index.css scripts/check-inline-styles.mjs tests/scripts/check-inline-styles.test.js package.json
git commit -m "重构：移除工作台内联样式以支持严格 CSP"
```

---

### Task 5: Dashboard 共享装配与运行时能力位

**Files:**
- Create: `src/dashboard/capabilities.js`
- Create: `src/dashboard/app.js`
- Create: `src/dashboard/main-extension.js`
- Modify: `src/dashboard/index.js`
- Modify: `src/dashboard/views/settings-view.js`
- Modify: `src/dashboard/views/all-tasks-view.js`
- Modify: `src/dashboard/shortcuts.js`
- Modify: `src/dashboard/resource-picker.js`
- Test: `tests/services/dashboard-capabilities.test.js`

**Interfaces:**
- Produces: `mountDashboard({ services, runtime })`；`runtime.capabilities` 见 spec §9.2。
- Consumes: 现有视图、控制器、Toast、快速新增。

- [ ] **Step 1: 写路由能力测试**

新建 `tests/services/dashboard-capabilities.test.js`：

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { pickRoute } from '../../src/dashboard/capabilities.js';

test('未启用的路由回退到 today', () => {
  const capabilities = { views: ['today', 'inbox', 'settings'] };
  assert.equal(pickRoute('week', capabilities), 'today');
  assert.equal(pickRoute('settings', capabilities), 'settings');
  assert.equal(pickRoute('unknown', capabilities), 'today');
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/services/dashboard-capabilities.test.js`
Expected: FAIL，`app.js` 不存在。

- [ ] **Step 3: 创建 capabilities.js 与 app.js**

`src/dashboard/capabilities.js`（纯函数，不导入任何视图或 DOM）：

```js
export function pickRoute(route, capabilities) {
  const views = capabilities?.views ?? [];
  return views.includes(route) ? route : 'today';
}
```

把 `src/dashboard/index.js` 第 37-52 行（`routeMeta`）与第 53-587 行整体迁移到 `app.js`，并遵守两条硬性边界：

1. `app.js` 顶层只允许 `import`、`routeMeta` 常量与函数声明；不得出现 `document`、`chrome`、仓储/服务构造或 `initialize()` 调用。所有 DOM 查询、事件绑定和 `initialize()` 都在 `mountDashboard` 内部执行。
2. 删除原第 3-14、27-28、32-34 行的仓储/服务导入与第 53-77 行的构造，改为从参数解构：

```js
import { formatLocalDay, toLocalDate } from '../domain/dates.js';
import { applyTheme, THEME_SETTINGS } from '../shared/theme.js';
import { DashboardController } from './dashboard-controller.js';
import { UndoController } from './undo-controller.js';
import { createTaskEditor } from './task-editor.js';
import { createTodayView } from './views/today-view.js';
import { createWeekView } from './views/week-view.js';
import { createMonthView } from './views/month-view.js';
import { createInboxView } from './views/inbox-view.js';
import { createAllTasksView } from './views/all-tasks-view.js';
import { createCompletedView } from './views/completed-view.js';
import { createTrashView } from './views/trash-view.js';
import { createHistoryView } from './views/history-view.js';
import { createSettingsView } from './views/settings-view.js';
import { createShortcutHandler } from './shortcuts.js';
import { createNavBadges } from './nav-badges.js';
import { readRoute, readViewSection, writeRoute, DEFAULT_ROUTE } from './hash.js';
import { createResourcePicker } from './resource-picker.js';
import { createResourcesView } from './views/resources-view.js';
import { pickRoute } from './capabilities.js';

export function mountDashboard({ services, runtime }) {
  const {
    taskService, subtaskService, recurringService, query, statistics, summaryService,
    resourceService, settingsRepository, backupService, csvService, tagService,
  } = services;
  const capabilities = runtime.capabilities;
  // 原第 78-587 行整体粘贴到这里；第 78 行的 const root 是唯一声明，不要再单独声明一次。
  // 以下三处必须显式接线（原调用点分别在 326、352、556 行附近）：
  //   createSettingsView({ ...原参数, capabilities, confirmAction })
  //   createResourcePicker({ ...原参数, referenceFiles: capabilities.referenceFiles })
  //   createShortcutHandler({ ...原参数, enabledViews: capabilities.views })
  // 其余 DOM 装配原样保留，并按下表替换 chrome.runtime：
  // 原第 348 行 sendMessage -> runtime.notifyTaskChanged(message.taskId)
  // 原第 368 行 chrome.runtime.sendMessage -> runtime.notifyTaskChanged(result.task.id)
  // 原第 564 行 chrome.runtime.onMessage.addListener -> runtime.onExternalChange(handler)
  // 文件末尾在这里调用 initialize()，不要在模块顶层调用。
}
```

`mountDashboard` 内部必须使用 `services.taskService`、`services.subtaskService`、`services.recurringService`、`services.query`、`services.statistics`、`services.summaryService`、`services.resourceService`、`services.settingsRepository`、`services.backupService`、`services.csvService`、`services.tagService`。

资料计数按能力位关闭，避免 Web 端逐任务 N+1。原第 93-95 行已有一个 `getResourceCounts` 函数声明，必须**原地删除它**，在 `viewOptions`（原第 299 行）之前只保留这一处条件版；两份声明会在同一作用域触发 `SyntaxError`，放到 `viewOptions` 之后又会因 TDZ 报错：

```js
const getResourceCounts = capabilities.resources
  ? async (tasks) => new Map(await Promise.all(tasks.map(async (task) => [
      task.id, (await resourceService.listTaskIds(task.id)).length,
    ])))
  : undefined;
```

`viewOptions` 中的 `getResourceCounts` 使用这个变量；`all-tasks-view` 的 `showResourceFilter` 使用 `capabilities.resources`。

- [ ] **Step 4: 创建扩展入口**

`src/dashboard/main-extension.js`：

```js
import { TaskRepository } from '../data/task-repository.js';
import { RecurringTemplateRepository } from '../data/recurring-template-repository.js';
import { TagRepository } from '../data/tag-repository.js';
import { SettingsRepository } from '../data/settings-repository.js';
import { ResourceRepository } from '../data/resource-repository.js';
import { TaskService } from '../services/task-service.js';
import { TagService } from '../services/tag-service.js';
import { SubtaskService } from '../services/subtask-service.js';
import { TaskQueryService } from '../services/task-query-service.js';
import { StatisticsService } from '../services/statistics-service.js';
import { SummaryService } from '../services/summary-service.js';
import { BackupService } from '../services/backup-service.js';
import { CsvExportService } from '../services/csv-service.js';
import { RecurringService } from '../services/recurring-service.js';
import { ResourceService } from '../services/resource-service.js';
import { generateId } from '../shared/ids.js';
import { mountDashboard } from './app.js';

const repository = new TaskRepository();
const settingsRepository = new SettingsRepository();
const taskService = new TaskService(repository);
const subtaskService = new SubtaskService(taskService, repository);
const recurringService = new RecurringService({
  taskService,
  taskRepository: repository,
  templateRepository: new RecurringTemplateRepository(),
  subtaskService,
  generateId,
});
const query = new TaskQueryService(repository);
const statistics = new StatisticsService(repository);
const resourceRepository = new ResourceRepository();
const backupService = new BackupService(repository, {
  settingsRepository,
  resourceRepository,
  appVersion: chrome.runtime.getManifest().version,
});

mountDashboard({
  services: {
    taskService,
    subtaskService,
    recurringService,
    query,
    statistics,
    summaryService: new SummaryService({ statistics, query }),
    resourceService: new ResourceService(resourceRepository),
    settingsRepository,
    backupService,
    csvService: new CsvExportService(),
    tagService: new TagService(new TagRepository()),
  },
  runtime: {
    getVersion: () => chrome.runtime.getManifest().version,
    notifyTaskChanged: (taskId) => chrome.runtime.sendMessage({ type: 'TASK_CHANGED', taskId }),
    onExternalChange: (handler) => chrome.runtime.onMessage.addListener((message) => handler(message)),
    capabilities: {
      referenceFiles: true,
      badges: true,
      resources: true,
      welcome: true,
      views: ['today', 'tomorrow', 'week', 'month', 'inbox', 'resources', 'all', 'completed', 'trash', 'history', 'settings'],
      settingsSections: ['appearance', 'data', 'categories', 'tags', 'shortcuts', 'danger'],
    },
  },
});
```

- [ ] **Step 5: 缩减 index.js 为探测器**

```js
const entry = globalThis.chrome?.runtime?.id ? './main-extension.js' : '../web/main.js';
import(entry).catch((error) => {
  console.error('工作台启动失败', error);
  const message = document.querySelector('#toast');
  if (message !== null) {
    message.textContent = '工作台没有加载成功，请刷新页面重试。';
    message.hidden = false;
  }
});
```

- [ ] **Step 6: 增加导航隐藏与路由回退**

在 `app.js` 的 `mountDashboard` 内：

```js
for (const button of document.querySelectorAll('[data-route]')) {
  if (!capabilities.views.includes(button.dataset.route)) button.hidden = true;
}

async function navigate(route) {
  const nextRoute = pickRoute(route, capabilities);
  // 保留原 navigate 的其余逻辑
}
```

`shortcuts.js` 增加 `enabledViews` 参数，未启用的键直接忽略，而不是导航后回退：

```js
export function createShortcutHandler({ navigate, focusQuickAdd, focusSearch, isBlocked = () => false, enabledViews = null }) {
  const allowed = (route) => enabledViews === null || enabledViews.includes(route);
  const actions = {
    n: focusQuickAdd,
    f: focusSearch,
    t: () => { if (allowed('today')) navigate('today'); },
    w: () => { if (allowed('week')) navigate('week'); },
    m: () => { if (allowed('month')) navigate('month'); },
  };
  // 其余逻辑保持不变
}
```

`app.js` 传入 `enabledViews: capabilities.views`。

- [ ] **Step 7: 设置页能力裁剪**

`settings-view.js` 的 `createSettingsView` 增加参数：

```js
capabilities = { settingsSections: ['appearance', 'data', 'categories', 'tags', 'shortcuts', 'danger'] },
confirmAction = async () => false,
```

用 `const sections = new Set(capabilities.settingsSections);` 包裹各 `<section>` 模板。**所有**区块相关的查询都必须允许元素不存在（Web 端只渲染 `categories` 与 `tags`）：

```js
const themeSelect = root.querySelector('[data-theme-setting]');
if (themeSelect !== null) {
  themeSelect.value = selectedTheme;
  themeSelect.addEventListener('change', () => { /* 原逻辑 */ });
}

root.querySelector('#export-backup')?.addEventListener('click', () => {
  runViewAction(() => exportBackup(signal), { signal, onError });
});
root.querySelector('#export-csv')?.addEventListener('click', () => {
  runViewAction(() => exportCsv(), { signal, onError });
});
root.querySelector('#import-file')?.addEventListener('change', (event) => {
  // 原逻辑
});

const clearDialog = root.querySelector('#clear-all-dialog');
const clearTrigger = root.querySelector('#clear-all-data');
clearTrigger?.addEventListener('click', () => {
  clearDialog.showModal();
  clearDialog.querySelector('[value="cancel"]')?.focus();
});
clearDialog?.addEventListener('close', () => {
  // 原逻辑
});
```

`renderDataState` 已在 `#data-state` 不存在时提前返回，无需改动；分类相关的 `renderCategoryList` 也只在 `sections.has('categories')` 时绑定。除主题/导出/清空外，`#create-category`、`.category-list`、`#delete-category-dialog`、`#category-message` 等区块内查询也必须用 `?.` 或先判空：Web 端可以不渲染某个区块，未判空的 `addEventListener` 会直接抛错并让整页空白。

- [ ] **Step 8: Web 禁用本机路径引用**

`createResourcePicker` 增加 `referenceFiles = true` 参数；为 `false` 时强制上传副本，不提供“引用本机路径”模式。注意 `updateTypeFields()` 每次切换类型都会重算 `data-resource-copy-field` 的可见性，必须同时受 `referenceFiles` 约束，否则切到 `file` 类型时副本字段会被重新显示：

```js
export function createResourcePicker({ dialog, resourceService, onChanged, onError, referenceFiles = true }) {
  // ...原查询与状态不变

  function updateTypeFields() {
    const isUrl = type.value === 'url';
    const isSnippet = type.value === 'snippet';
    const isFile = type.value === 'file';
    dialog.querySelector('[data-resource-url-field]').hidden = !isUrl;
    dialog.querySelector('[data-resource-snippet-field]').hidden = !isSnippet;
    dialog.querySelector('[data-resource-file-field]').hidden = !isFile;
    dialog.querySelector('[data-resource-copy-field]').hidden = !isFile || !referenceFiles;
    url.required = isUrl;
    content.required = isSnippet;
    file.required = isFile;
  }

  if (!referenceFiles) {
    saveCopy.checked = true;
    saveCopy.disabled = true;
  }
  // 提交时：
  const saveCopyValue = referenceFiles ? saveCopy.checked : true;
  resource = await resourceService.createFile({ ..., saveCopy: saveCopyValue });
}
```

接线点只在 `app.js`：原第 352 行附近的 `createResourcePicker({ dialog, resourceService, onChanged, onError })` 改为传入 `referenceFiles: capabilities.referenceFiles`。`task-editor.js` 不直接创建 ResourcePicker（只通过 `app.js` 注入的打开回调），不要在其内部读取 `capabilities`；Web 端 `capabilities.referenceFiles` 设为 `false`。

新增标签管理 section（仅 `sections.has('tags')` 时输出）：

```js
<section class="view-section view-section--panel" id="tag-management" aria-labelledby="tag-heading">
  <div class="section-heading"><div><h2 id="tag-heading">标签</h2><p>删除标签会把任务上的该标签移除，任务本身不会删除。</p></div></div>
  <form id="create-tag" class="category-create">
    <label class="sr-only" for="new-tag">新标签名称</label>
    <input id="new-tag" name="name" maxlength="100" placeholder="输入新标签名称……" required>
    <button type="submit" class="button-primary">创建标签</button>
  </form>
  <p class="form-message" id="tag-message" role="alert"></p>
  <ul class="tag-list">${(await tagService.list()).map((tag) => `<li><span>${escapeHtml(tag.name)}</span><button type="button" data-tag-delete="${escapeHtml(tag.id)}">删除</button></li>`).join('')}</ul>
</section>
```

提交处理：

```js
root.querySelector('#create-tag')?.addEventListener('submit', (event) => {
  event.preventDefault();
  runViewAction(async () => {
    const input = root.querySelector('#new-tag');
    await tagService.create(input.value);
    input.value = '';
    await render(signal);
  }, { signal, onError });
});

root.querySelector('.tag-list')?.addEventListener('click', (event) => {
  const id = event.target.closest('[data-tag-delete]')?.dataset.tagDelete;
  if (id === undefined) return;
  runViewAction(async () => {
    const ok = await confirmAction({
      title: '删除标签？',
      message: '任务上的这个标签会被移除，任务本身不会删除。',
      confirmLabel: '删除标签',
    });
    if (!ok) return;
    await tagService.deleteAndDetach(id);
    await render(signal);
  }, { signal, onError });
});
```

- [ ] **Step 9: 全部任务资料筛选能力**

`all-tasks-view.js` 参数增加 `showResourceFilter = true`；筛选区输出 `hasResources` 的条件改为 `showResourceFilter ? '<label>资料…</label>' : ''`；`app.js` 传 `showResourceFilter: capabilities.resources`。

- [ ] **Step 10: 运行扩展测试**

Run: `node --test tests/services/dashboard-capabilities.test.js && npm run test:e2e:shared`
Expected: PASS，扩展行为不回归。

- [ ] **Step 11: 提交**

```bash
git add src/dashboard/index.js src/dashboard/app.js src/dashboard/main-extension.js src/dashboard/capabilities.js src/dashboard/views/settings-view.js src/dashboard/views/all-tasks-view.js src/dashboard/shortcuts.js src/dashboard/resource-picker.js tests/services/dashboard-capabilities.test.js
git commit -m "重构：抽取工作台共享装配并增加运行时能力位"
```

---

### Task 6: 仓储契约模块与共享测试套件

**Files:**
- Create: `src/data/contracts.js`
- Create: `tests/contract/repository-suite.js`
- Create: `tests/contract/in-memory.test.js`
- Create: `tests/contract/indexeddb.test.js`
- Create: `tests/helpers/fake-indexed-db.js`
- Modify: `tests/services/repository-contract.test.js`（改用抽出的 IndexedDB 替身）
- Test: `tests/contract/in-memory.test.js`、`tests/contract/indexeddb.test.js`

**Interfaces:**
- Produces: `REPOSITORY_METHODS`、`NULLABLE_METHODS`、`VOID_METHODS`、`HTTP_COMMAND_METHODS`；`registerRepositoryContract({ label, createRepositories })`。
- `createRepositories()` 返回 `{ tasks, tags, templates, resources, settings }`，可选 `dispose()`；套件在每个用例结束时调用 `dispose`。
- `tests/helpers/fake-indexed-db.js` 导出 `IndexedDbFake`、`installIdbKeyRange()` 与 `asyncRequest(result)`（原测试里的 `ConstraintRaceDatabase` 仍需要它）。

- [ ] **Step 1: 创建 contracts.js**

```js
export const REPOSITORY_METHODS = Object.freeze({
  tasks: ['create', 'findByOccurrenceKey', 'createIfOccurrenceAbsent', 'get', 'update', 'list',
    'listTrashed', 'permanentlyDelete', 'deleteCreated', 'listScheduled', 'listCompleted',
    'listCreated', 'listByLifecycle', 'listByParent', 'listEventsByOccurredAt', 'getMany',
    'search', 'createCategory', 'getCategory', 'listCategories', 'updateCategory',
    'deleteCategoryAndMoveTasks', 'exportAll', 'replaceAll'],
  tags: ['create', 'get', 'list', 'update', 'deleteAndDetach'],
  templates: ['createWithTask', 'get', 'list', 'update', 'exportAll'],
  resources: ['create', 'get', 'update', 'list', 'attachTask', 'detachTask', 'listForTask',
    'listTaskIds', 'delete', 'exportAll', 'replaceAll'],
  settings: ['getSettings', 'saveSettings', 'getMetadata', 'saveMetadata'],
});

export const NULLABLE_METHODS = new Set([
  'tasks.get', 'tasks.findByOccurrenceKey', 'tasks.getCategory',
  'tags.get', 'templates.get', 'resources.get',
  'settings.getSettings', 'settings.getMetadata',
]);

export const VOID_METHODS = new Set([
  'tasks.replaceAll', 'tags.deleteAndDetach',
  'resources.replaceAll', 'resources.attachTask', 'resources.detachTask', 'resources.delete',
]);

export const HTTP_COMMAND_METHODS = new Set([
  'tasks.create', 'tasks.findByOccurrenceKey', 'tasks.createIfOccurrenceAbsent', 'tasks.get',
  'tasks.update', 'tasks.list', 'tasks.listTrashed', 'tasks.permanentlyDelete', 'tasks.deleteCreated',
  'tasks.listScheduled', 'tasks.listCompleted', 'tasks.listCreated', 'tasks.listByLifecycle',
  'tasks.listByParent', 'tasks.listEventsByOccurredAt', 'tasks.getMany', 'tasks.search',
  'tasks.createCategory', 'tasks.getCategory', 'tasks.listCategories', 'tasks.updateCategory',
  'tasks.deleteCategoryAndMoveTasks',
  'tags.create', 'tags.get', 'tags.list', 'tags.update', 'tags.deleteAndDetach',
  'templates.createWithTask', 'templates.get', 'templates.list', 'templates.update',
  'resources.create', 'resources.get', 'resources.update', 'resources.list', 'resources.attachTask',
  'resources.detachTask', 'resources.listForTask', 'resources.listTaskIds', 'resources.delete',
  'settings.getSettings', 'settings.saveSettings', 'settings.getMetadata', 'settings.saveMetadata',
]);
```

`HTTP_COMMAND_METHODS` 是显式枚举的允许列表；`tasks.exportAll`、`tasks.replaceAll`、`resources.exportAll`、`resources.replaceAll` 不在其中，HTTP 客户端不能整库导出或覆盖。

- [ ] **Step 2: 创建共享套件**

`tests/contract/repository-suite.js` 导出：

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';

// 每个用例单独建实现；实现可返回 dispose，用于关闭服务器、删除临时目录。
async function withRepositories(createRepositories, body) {
  const repositories = await createRepositories();
  try {
    await body(repositories);
  } finally {
    await repositories.dispose?.();
  }
}

export function registerRepositoryContract({ label, createRepositories }) {
  test(`${label}：任务创建、读取、更新与 revision 冲突`, () => withRepositories(createRepositories, async ({ tasks }) => {
    const task = createTask({ title: '报价' }, NOW, 't1');
    await tasks.create(task, { id: 'e1', taskId: 't1', type: 'CREATE', occurredAt: NOW, detail: null });
    assert.equal((await tasks.get('t1')).title, '报价');
    await assert.rejects(
      () => tasks.update({ ...task, title: '改名' }, 99, { id: 'e2', taskId: 't1', type: 'EDIT', occurredAt: NOW, detail: null }),
      (error) => error.name === 'ConflictError',
    );
  }));

  test(`${label}：排序与空值`, () => withRepositories(createRepositories, async ({ tasks }) => {
    const parent = createTask({ title: '父' }, NOW, 'p');
    const z = { ...createTask({ title: '后' }, NOW, 'z'), parentId: 'p' };
    const a = { ...createTask({ title: '先' }, NOW, 'a'), parentId: 'p' };
    for (const [task, eventId] of [[parent, 'ep'], [z, 'ez'], [a, 'ea']]) {
      await tasks.create(task, { id: eventId, taskId: task.id, type: 'CREATE', occurredAt: NOW, detail: null });
    }
    assert.deepEqual((await tasks.listByParent('p')).map((task) => task.id), ['a', 'z']);
    assert.equal(await tasks.get('missing'), undefined);
    assert.deepEqual(await tasks.getMany(['z', 'missing', 'a']), [
      (await tasks.get('z')), (await tasks.get('a')),
    ]);
  }));

  test(`${label}：搜索、唯一约束与分类迁移`, () => withRepositories(createRepositories, async ({ tasks }) => {
    const task = createTask({ title: '客户报价' }, NOW, 's1');
    await tasks.create(task, { id: 'es1', taskId: 's1', type: 'CREATE', occurredAt: NOW, detail: null });
    assert.deepEqual((await tasks.search('报价')).map((item) => item.id), ['s1']);

    const category = await tasks.createCategory({ id: 'c1', name: '销售' });
    await tasks.updateCategory({ ...category, name: '销售二部' });
    assert.equal((await tasks.getCategory('c1')).name, '销售二部');

    const moved = await tasks.deleteCategoryAndMoveTasks('c1', null, {
      updatedAt: NOW,
      createEvent: (item) => ({ id: `m-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: { fromCategoryId: 'c1', toCategoryId: null } }),
    });
    assert.equal(moved.length, 0);
  }));

  test(`${label}：标签删除会移除任务标签并递增 revision`, () => withRepositories(createRepositories, async ({ tasks, tags }) => {
    const task = createTask({ title: '客户', tagIds: ['tag1'] }, NOW, 't1');
    await tasks.create(task, { id: 'e1', taskId: 't1', type: 'CREATE', occurredAt: NOW, detail: null });
    await tags.create({ id: 'tag1', name: '客户', createdAt: NOW, updatedAt: NOW });
    await tags.deleteAndDetach('tag1', {
      updatedAt: NOW,
      createEvent: (item) => ({ id: `d-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: { removedTagId: 'tag1' } }),
    });
    const updated = await tasks.get('t1');
    assert.deepEqual(updated.tagIds, []);
    assert.equal(updated.revision, 1);
  }));
}
```

- [ ] **Step 3: 接入 InMemory**

`tests/contract/in-memory.test.js`：

```js
import { registerRepositoryContract } from './repository-suite.js';
import {
  InMemoryResourceRepository,
  InMemoryStorageArea,
  InMemoryTagRepository,
  InMemoryTaskRepository,
} from '../helpers/fakes.js';
import { SettingsRepository } from '../../src/data/settings-repository.js';
import { InMemoryRecurringTemplateRepository } from '../helpers/fakes.js';

registerRepositoryContract({
  label: 'InMemory',
  createRepositories: async () => {
    const tasks = new InMemoryTaskRepository();
    return {
      tasks,
      tags: new InMemoryTagRepository([], { taskRepository: tasks }),
      templates: new InMemoryRecurringTemplateRepository([], tasks),
      resources: new InMemoryResourceRepository(),
      settings: new SettingsRepository(new InMemoryStorageArea()),
    };
  },
});
```

- [ ] **Step 4: 抽出 IndexedDB 替身并接入契约套件**

`tests/services/repository-contract.test.js` 里已有手写的 IndexedDB 替身。把它抽出，避免契约套件再复制一份：

1. 新建 `tests/helpers/fake-indexed-db.js`，把原文件第 50-58 行的 `globalThis.IDBKeyRange` 定义改成导出的 `installIdbKeyRange()`；把第 60-212 行的 `asyncRequest`、`keysFor`、`IndexedDbFake`、`compareIndexedKeys` 原样搬入，并导出 `IndexedDbFake` 与 `asyncRequest`。文件顶部补 `import { createSearchIndexRecord } from '../../src/data/search-index.js';`——替身构造函数会用它在 `searchIndex` store 里建记录，不补会直接 `ReferenceError`。
2. 替身构造函数补齐资料相关 store：`resources: new Map()` 与 `resourceBlobs: new Map()`，并在非 `searchIndex` 的索引表里补 `resourceId: { keyPath: 'resourceId' }`（`taskResources` 的 `resourceId` 索引）。
3. 原测试文件删除这段本地实现，改为：

```js
import { IndexedDbFake, asyncRequest, installIdbKeyRange } from '../helpers/fake-indexed-db.js';

installIdbKeyRange();
```

`ConstraintRaceDatabase`（原第 225-261 行）继续调用 `asyncRequest`，因此必须导入；其余 `new IndexedDbFake(...)` 调用点不改。

新建 `tests/contract/indexeddb.test.js`：

```js
import { registerRepositoryContract } from './repository-suite.js';
import { IndexedDbFake, installIdbKeyRange } from '../helpers/fake-indexed-db.js';
import { InMemoryStorageArea } from '../helpers/fakes.js';
import { TaskRepository } from '../../src/data/task-repository.js';
import { TagRepository } from '../../src/data/tag-repository.js';
import { RecurringTemplateRepository } from '../../src/data/recurring-template-repository.js';
import { ResourceRepository } from '../../src/data/resource-repository.js';
import { SettingsRepository } from '../../src/data/settings-repository.js';

installIdbKeyRange();

registerRepositoryContract({
  label: 'IndexedDB',
  createRepositories: async () => {
    const database = new IndexedDbFake();
    return {
      tasks: new TaskRepository(database),
      tags: new TagRepository(database),
      templates: new RecurringTemplateRepository(database),
      resources: new ResourceRepository(database),
      settings: new SettingsRepository(new InMemoryStorageArea()),
    };
  },
});
```

- [ ] **Step 5: 运行**

Run: `node --test tests/contract/in-memory.test.js tests/contract/indexeddb.test.js tests/services/repository-contract.test.js`
Expected: PASS（若契约失败，先修 Task 2 的替身或既有仓储，不要在套件里放宽断言）。

- [ ] **Step 6: 提交**

```bash
git add src/data/contracts.js tests/contract/repository-suite.js tests/contract/in-memory.test.js tests/contract/indexeddb.test.js tests/helpers/fake-indexed-db.js tests/services/repository-contract.test.js
git commit -m "测试：新增仓储端口契约与 IndexedDB/内存实现套件"
```

### Task 7: SQLite schema、连接、事务作用域与迁移

**Files:**
- Create: `server/storage/sqlite/schema.js`
- Create: `server/storage/sqlite/connection.js`
- Create: `server/storage/sqlite/migrations.js`
- Create: `server/storage/sqlite/lock.js`
- Create: `server/storage/sqlite/busy.js`
- Test: `tests/server/sqlite-connection.test.js`

**Interfaces:**
- Produces: `SERVER_SCHEMA_VERSION`、`openDatabase({ dataDir, migrate, isServer })`、`withTransaction(connection, fn, mode)`、`acquireServerLock(dataDir)`、`releaseLock(lock)`、`withBusyRetry(fn)`。
- `openDatabase` 是异步函数，完成迁移后直接返回 connection：`{ db, dbPath, dataDir, inTransaction }`；所有调用方都写 `await openDatabase({ dataDir })`。
- `migrate: false` 用于 `doctor` 只读诊断；`isServer: true` 表示调用方已持有 `server.lock`，不得因自身锁而拒绝迁移。
- 并发写锁（`SQLITE_BUSY`）由 `withBusyRetry` 统一处理：最多重试 3 次，间隔 50/150/350ms 加 0–39ms 抖动；耗尽后抛 `BusyError`（`name === 'BusyError'`，消息“数据库正忙，请稍后重试”），CLI 映射为退出码 5。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase, withTransaction } from '../../server/storage/sqlite/connection.js';
import { withBusyRetry } from '../../server/storage/sqlite/busy.js';
import { SERVER_SCHEMA_VERSION } from '../../server/storage/sqlite/schema.js';

test('SQLite 建库、版本、WAL 与事务回滚', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    assert.equal(connection.db.prepare('PRAGMA user_version').get().user_version, SERVER_SCHEMA_VERSION);
    assert.equal(connection.db.prepare('PRAGMA journal_mode').get().journal_mode, 'wal');
    await assert.rejects(() => withTransaction(connection, async () => {
      connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('a', '"1"');
      throw new Error('boom');
    }), /boom/);
    assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM app_state').get().count, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('嵌套 withTransaction 加入外层事务', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    await assert.rejects(() => withTransaction(connection, async () => {
      await withTransaction(connection, async () => {
        connection.db.prepare('INSERT INTO app_state (key, value) VALUES (?, ?)').run('k', '"v"');
      });
      throw new Error('outer');
    }), /outer/);
    assert.equal(connection.db.prepare('SELECT COUNT(*) AS count FROM app_state').get().count, 0);
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('SQLITE_BUSY 自动重试后成功', async () => {
  let calls = 0;
  const result = await withBusyRetry(() => {
    calls += 1;
    if (calls < 3) {
      const error = new Error('database is locked');
      error.code = 'SQLITE_BUSY';
      throw error;
    }
    return 'ok';
  });
  assert.equal(result, 'ok');
  assert.equal(calls, 3);
});

test('重试耗尽后抛出 BusyError', async () => {
  await assert.rejects(() => withBusyRetry(() => {
    const error = new Error('database is locked');
    error.code = 'SQLITE_BUSY';
    throw error;
  }), (error) => error.name === 'BusyError' && /数据库正忙/.test(error.message));
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/sqlite-connection.test.js`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 写 schema.js**

```js
export const SERVER_SCHEMA_VERSION = 1;

export const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  tagIds TEXT NOT NULL,
  scheduledDate TEXT,
  lifecycle TEXT NOT NULL,
  completedAt TEXT,
  createdAt TEXT NOT NULL,
  categoryId TEXT,
  trashedAt TEXT,
  parentId TEXT,
  seriesId TEXT,
  occurrenceKey TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_tasks_scheduledDate ON tasks(scheduledDate);
CREATE INDEX IF NOT EXISTS idx_tasks_lifecycle ON tasks(lifecycle);
CREATE INDEX IF NOT EXISTS idx_tasks_completedAt ON tasks(completedAt);
CREATE INDEX IF NOT EXISTS idx_tasks_createdAt ON tasks(createdAt);
CREATE INDEX IF NOT EXISTS idx_tasks_categoryId ON tasks(categoryId);
CREATE INDEX IF NOT EXISTS idx_tasks_trashedAt ON tasks(trashedAt);
CREATE INDEX IF NOT EXISTS idx_tasks_parentId ON tasks(parentId);
CREATE INDEX IF NOT EXISTS idx_tasks_seriesId ON tasks(seriesId);

CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, taskId TEXT NOT NULL, occurredAt TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_taskId ON events(taskId);
CREATE INDEX IF NOT EXISTS idx_events_occurredAt ON events(occurredAt);
CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recurring_templates (
  id TEXT PRIMARY KEY, active INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_templates_active ON recurring_templates(active);
CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, updatedAt TEXT NOT NULL, storageMode TEXT, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resources_type ON resources(type);
CREATE INDEX IF NOT EXISTS idx_resources_updatedAt ON resources(updatedAt);
CREATE INDEX IF NOT EXISTS idx_resources_storageMode ON resources(storageMode);
CREATE TABLE IF NOT EXISTS resource_blobs (id TEXT PRIMARY KEY, blob BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS task_resources (
  taskId TEXT NOT NULL, resourceId TEXT NOT NULL, position INTEGER NOT NULL, createdAt TEXT NOT NULL,
  PRIMARY KEY (taskId, resourceId)
);
CREATE INDEX IF NOT EXISTS idx_task_resources_taskId ON task_resources(taskId);
CREATE INDEX IF NOT EXISTS idx_task_resources_resourceId ON task_resources(resourceId);
CREATE TABLE IF NOT EXISTS search_grams (
  gram TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY (gram, task_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_search_grams_task ON search_grams(task_id);
CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;
```

- [ ] **Step 4: 写 migrations.js 与 connection.js**

`migrations.js`：

```js
import { backup } from 'node:sqlite';
import path from 'node:path';
import { SCHEMA_V1, SERVER_SCHEMA_VERSION } from './schema.js';
import { withBusyRetry } from './busy.js';

export function readUserVersion(db) {
  return db.prepare('PRAGMA user_version').get().user_version;
}

export async function migrate(connection) {
  const current = readUserVersion(connection.db);
  if (current > SERVER_SCHEMA_VERSION) {
    throw new Error('数据库由更高版本的 WorkTodo 创建，请升级后再试');
  }
  if (current === SERVER_SCHEMA_VERSION) return;
  if (current > 0) {
    const snapshot = path.join(connection.dataDir, 'backups',
      `pre-migration-v${current}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
    await backup(connection.db, snapshot);
  }
  await withBusyRetry(() => connection.db.exec('BEGIN IMMEDIATE'));
  try {
    const version = readUserVersion(connection.db);
    if (version < 1) connection.db.exec(SCHEMA_V1);
    connection.db.exec(`PRAGMA user_version = ${SERVER_SCHEMA_VERSION}`);
    connection.db.exec('COMMIT');
  } catch (error) {
    connection.db.exec('ROLLBACK');
    throw error;
  }
}
```

`connection.js`：

```js
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

import { migrate, readUserVersion } from './migrations.js';
import { acquireMigrationLock, isServerRunning } from './lock.js';
import { withBusyRetry } from './busy.js';
import { SERVER_SCHEMA_VERSION } from './schema.js';

export async function openDatabase({ dataDir, migrate: runMigrations = true, isServer = false }) {
  mkdirSync(path.join(dataDir, 'backups'), { recursive: true });
  const dbPath = path.join(dataDir, 'worktodo.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA busy_timeout = 3000');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = OFF');
  const connection = { db, dbPath, dataDir, inTransaction: 0 };
  if (!runMigrations) return connection;
  if (readUserVersion(db) !== SERVER_SCHEMA_VERSION && !isServer && isServerRunning(dataDir)) {
    db.close();
    const error = new Error('服务器正在运行，请先停止服务器再升级数据库');
    error.name = 'ServerRunningError';
    throw error;
  }
  // 已是最新版本时不加锁，避免并发启动的 CLI 在 migration.lock 上互相阻塞。
  const lock = readUserVersion(db) === SERVER_SCHEMA_VERSION
    ? null
    : acquireMigrationLock(dataDir);
  try {
    await migrate(connection);
  } catch (error) {
    db.close();
    throw error;
  } finally {
    lock?.release();
  }
  return connection;
}

export async function withTransaction(connection, fn, mode = 'IMMEDIATE') {
  if (connection.inTransaction > 0) {
    connection.inTransaction += 1;
    try {
      return await fn();
    } finally {
      connection.inTransaction -= 1;
    }
  }
  await withBusyRetry(() => connection.db.exec(`BEGIN ${mode}`));
  connection.inTransaction = 1;
  try {
    const result = await fn();
    await withBusyRetry(() => connection.db.exec('COMMIT'));
    return result;
  } catch (error) {
    connection.db.exec('ROLLBACK');
    throw error;
  } finally {
    connection.inTransaction = 0;
  }
}
```

`BEGIN` 与 `COMMIT` 都要走 `withBusyRetry`：`SQLITE_BUSY` 发生在 BEGIN 时事务尚未开始，发生在 COMMIT 时事务仍然有效，两者都可以安全重试。

所有调用方统一写 `const connection = await openDatabase({ dataDir })`，不再提供 `openWorkTodoDatabase` 之类的包装。

- [ ] **Step 5: 写 lock.js**

```js
import { closeSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import path from 'node:path';

function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

export function acquireLock(dataDir, name) {
  const file = path.join(dataDir, name);
  try {
    const fd = openSync(file, 'wx');
    writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
    closeSync(fd);
    return { file, release: () => { try { unlinkSync(file); } catch {} } };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    let owner;
    try {
      owner = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      throw new Error(`锁文件 ${name} 无法读取，请手动检查 ${file}`);
    }
    if (Number.isInteger(owner.pid) && isAlive(owner.pid)) {
      throw new Error(`另一个 WorkTodo 进程正在使用数据目录（PID ${owner.pid}）`);
    }
    unlinkSync(file);
    return acquireLock(dataDir, name);
  }
}

export function acquireServerLock(dataDir) { return acquireLock(dataDir, 'server.lock'); }
export function acquireMigrationLock(dataDir) { return acquireLock(dataDir, 'migration.lock'); }
export function isServerRunning(dataDir) {
  try {
    const owner = JSON.parse(readFileSync(path.join(dataDir, 'server.lock'), 'utf8'));
    return Number.isInteger(owner.pid) && isAlive(owner.pid);
  } catch {
    return false;
  }
}
```

- [ ] **Step 6: 写 busy.js（SQLITE_BUSY 重试）**

```js
const BUSY_DELAYS = [50, 150, 350];

export function isBusyError(error) {
  return error?.code === 'SQLITE_BUSY'
    || error?.errcode === 5
    || /SQLITE_BUSY|database is locked/i.test(error?.message ?? '');
}

export async function withBusyRetry(fn, delays = BUSY_DELAYS) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      if (!isBusyError(error) || attempt >= delays.length) {
        if (isBusyError(error)) {
          const busy = new Error('数据库正忙，请稍后重试');
          busy.name = 'BusyError';
          busy.cause = error;
          throw busy;
        }
        throw error;
      }
      const delay = delays[attempt] + Math.floor(Math.random() * 40);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
```

- [ ] **Step 7: 运行测试**

Run: `node --test tests/server/sqlite-connection.test.js`
Expected: PASS。若 `node:sqlite` 的 `backup` 导入名不同，按 Node 24 实际导出调整（`import { backup } from 'node:sqlite'`）。

- [ ] **Step 8: 提交**

```bash
git add server/storage/sqlite/schema.js server/storage/sqlite/migrations.js server/storage/sqlite/connection.js server/storage/sqlite/lock.js server/storage/sqlite/busy.js tests/server/sqlite-connection.test.js
git commit -m "新增：SQLite 基础设施、迁移锁与忙等重试"
```

---

### Task 8: SQLite 任务仓储（任务 CRUD、查询、搜索）

**Files:**
- Create: `server/storage/sqlite/mappers.js`
- Create: `server/storage/sqlite/task-repository.js`
- Test: `tests/server/sqlite-task-repository.test.js`

**Interfaces:**
- Produces: `SqliteTaskRepository`，构造参数 `{ connection }`；实现 TaskRepository 的前 17 个方法。
- Consumes: `withTransaction`、`materializeTaskRelationships`、`createSearchIndexRecord`。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { SqliteTaskRepository } from '../../server/storage/sqlite/task-repository.js';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';
const EVENT = (id, taskId, type = 'CREATE') => ({ id, taskId, type, occurredAt: NOW, detail: null });

test('SQLite 任务创建、查询、搜索与 revision 冲突', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    const repo = new SqliteTaskRepository({ connection });
    const task = createTask({ title: '客户报价' }, NOW, 't1');
    await repo.create(task, EVENT('e1', 't1'));
    assert.equal((await repo.get('t1')).title, '客户报价');
    assert.deepEqual((await repo.search('报价')).map((item) => item.id), ['t1']);
    await assert.rejects(
      () => repo.update({ ...task, title: '改名' }, 99, EVENT('e2', 't1', 'EDIT')),
      (error) => error.name === 'ConflictError',
    );
    assert.equal((await repo.get('t1')).title, '客户报价');
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/sqlite-task-repository.test.js`
Expected: FAIL，模块不存在。

- [ ] **Step 3: 写 mappers.js**

```js
import { materializeTaskRelationships } from '../../../src/data/database.js';

export function toJson(value) {
  return JSON.parse(JSON.stringify(value));
}

export function taskToRow(task) {
  return {
    id: task.id,
    data: JSON.stringify(toJson(task)),
    tagIds: JSON.stringify(task.tagIds ?? []),
    scheduledDate: task.scheduledDate ?? null,
    lifecycle: task.lifecycle,
    completedAt: task.completedAt ?? null,
    createdAt: task.createdAt,
    categoryId: task.categoryId ?? null,
    trashedAt: task.trashedAt ?? null,
    parentId: task.parentId ?? null,
    seriesId: task.seriesId ?? null,
    occurrenceKey: task.occurrenceKey ?? null,
  };
}

export function taskFromRow(row) {
  return materializeTaskRelationships(JSON.parse(row.data));
}

export function eventToRow(event) {
  return { id: event.id, taskId: event.taskId, occurredAt: event.occurredAt, data: JSON.stringify(toJson(event)) };
}

export function eventFromRow(row) {
  return JSON.parse(row.data);
}

// node:sqlite 的唯一约束错误是普通 Error（code=ERR_SQLITE_ERROR），
// 这里统一成与其他仓储一致的 ConstraintError 名称。
export function asConstraintError(error, message = '数据已存在') {
  if (error?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(error.message)) {
    const wrapped = new Error(message);
    wrapped.name = 'ConstraintError';
    return wrapped;
  }
  return error;
}
```

- [ ] **Step 4: 写任务仓储**

```js
import { ConflictError, ValidationError } from '../../../src/domain/errors.js';
import { validateTask } from '../../../src/domain/task.js';
import { createSearchIndexRecord, normalizeSearchQuery, normalizeSearchText, querySearchGrams } from '../../../src/data/search-index.js';
import { withTransaction } from './connection.js';
import { eventFromRow, eventToRow, taskFromRow, taskToRow, asConstraintError } from './mappers.js';

function clone(value) { return structuredClone(value); }

function assertRevision(value) {
  if (!Number.isInteger(value) || value < 0) throw new ValidationError('expectedRevision 必须是非负整数');
}

function matchesCriteria(task, criteria = {}) {
  return Object.entries(criteria).every(([field, value]) => task[field] === value);
}

export class SqliteTaskRepository {
  #connection;

  constructor({ connection }) { this.#connection = connection; }

  #rows(sql, params = []) { return this.#connection.db.prepare(sql).all(...params); }
  #one(sql, params = []) { return this.#connection.db.prepare(sql).get(...params); }

  async create(task, event) {
    validateTask(task);
    return withTransaction(this.#connection, async () => {
      const row = taskToRow(task);
      try {
        this.#connection.db.prepare(`INSERT INTO tasks
          (id, data, tagIds, scheduledDate, lifecycle, completedAt, createdAt, categoryId, trashedAt, parentId, seriesId, occurrenceKey)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          row.id, row.data, row.tagIds, row.scheduledDate, row.lifecycle, row.completedAt,
          row.createdAt, row.categoryId, row.trashedAt, row.parentId, row.seriesId, row.occurrenceKey,
        );
      } catch (error) {
        throw asConstraintError(error, `任务 ${task.id} 已存在`);
      }
      const eventRow = eventToRow(event);
      this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
        .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
      this.#replaceSearch(task);
      return clone(task);
    });
  }

  async findByOccurrenceKey(occurrenceKey) {
    if (occurrenceKey === null || occurrenceKey === undefined) return undefined;
    const row = this.#one('SELECT data FROM tasks WHERE occurrenceKey = ?', [occurrenceKey]);
    return row === undefined ? undefined : clone(taskFromRow(row));
  }

  async createIfOccurrenceAbsent(task, event) {
    const existing = await this.findByOccurrenceKey(task.occurrenceKey);
    if (existing !== undefined) return { created: false, task: existing };
    try {
      return { created: true, task: await this.create(task, event) };
    } catch (error) {
      if (error?.name !== 'ConstraintError') throw error;
      const fallback = await this.findByOccurrenceKey(task.occurrenceKey);
      if (fallback === undefined) throw error;
      return { created: false, task: fallback };
    }
  }

  async get(id) {
    const row = this.#one('SELECT data FROM tasks WHERE id = ?', [id]);
    return row === undefined ? undefined : clone(taskFromRow(row));
  }

  async update(task, expectedRevision, event) {
    assertRevision(expectedRevision);
    validateTask(task);
    return withTransaction(this.#connection, async () => {
      const current = this.#one('SELECT data FROM tasks WHERE id = ?', [task.id]);
      if (current === undefined || JSON.parse(current.data).revision !== expectedRevision) {
        throw new ConflictError(task.id);
      }
      const next = { ...task, revision: expectedRevision + 1 };
      validateTask(next);
      const row = taskToRow(next);
      this.#connection.db.prepare(`UPDATE tasks SET data=?, tagIds=?, scheduledDate=?, lifecycle=?,
        completedAt=?, createdAt=?, categoryId=?, trashedAt=?, parentId=?, seriesId=?, occurrenceKey=?
        WHERE id=?`).run(
        row.data, row.tagIds, row.scheduledDate, row.lifecycle, row.completedAt, row.createdAt,
        row.categoryId, row.trashedAt, row.parentId, row.seriesId, row.occurrenceKey, row.id,
      );
      const eventRow = eventToRow(event);
      this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
        .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
      this.#replaceSearch(next);
      return clone(next);
    });
  }

  async list(criteria = {}) {
    return this.#rows('SELECT data FROM tasks ORDER BY id ASC')
      .map(taskFromRow)
      .filter((task) => matchesCriteria(task, criteria))
      .map(clone);
  }

  async listTrashed() {
    return this.#rows('SELECT data FROM tasks WHERE trashedAt IS NOT NULL ORDER BY trashedAt ASC, id ASC')
      .map(taskFromRow).map(clone);
  }

  async listScheduled(fromDate, toDate, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE scheduledDate >= ? AND scheduledDate <= ? ORDER BY scheduledDate ASC, id ASC', [fromDate, toDate])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listCompleted(fromIso, toIso, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE completedAt >= ? AND completedAt < ? ORDER BY completedAt ASC, id ASC', [fromIso, toIso])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listCreated(fromIso, toIso, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE createdAt >= ? AND createdAt < ? ORDER BY createdAt ASC, id ASC', [fromIso, toIso])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listByLifecycle(lifecycle, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE lifecycle = ? ORDER BY id ASC', [lifecycle])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listByParent(parentId, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE parentId = ? ORDER BY id ASC', [parentId])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listEventsByOccurredAt(fromIso, toIso, types = null) {
    const accepted = types === null ? null : new Set(types);
    return this.#rows('SELECT data FROM events WHERE occurredAt >= ? AND occurredAt < ? ORDER BY occurredAt ASC, id ASC', [fromIso, toIso])
      .map(eventFromRow).filter((event) => accepted === null || accepted.has(event.type)).map(clone);
  }

  async getMany(ids) {
    if (!Array.isArray(ids)) throw new ValidationError('ids 必须是数组');
    if (ids.length === 0) return [];
    return ids.map((id) => this.#one('SELECT data FROM tasks WHERE id = ?', [id]))
      .filter((row) => row !== undefined).map((row) => clone(taskFromRow(row)));
  }

  async search(text) {
    const query = normalizeSearchQuery(text);
    if (query.length === 0) {
      return this.#rows('SELECT data FROM tasks WHERE trashedAt IS NULL ORDER BY id ASC').map(taskFromRow).map(clone);
    }
    const grams = querySearchGrams(query);
    let ids = null;
    for (const gram of grams) {
      const rows = this.#rows('SELECT task_id FROM search_grams WHERE gram = ?', [gram]);
      const next = new Set(rows.map((row) => row.task_id));
      ids = ids === null ? next : new Set([...ids].filter((id) => next.has(id)));
      if (ids.size === 0) break;
    }
    if (ids === null) return [];
    return [...ids].sort().map((id) => this.#one('SELECT data FROM tasks WHERE id = ?', [id]))
      .filter((row) => row !== undefined)
      .map((row) => taskFromRow(row))
      .filter((task) => task.trashedAt === null)
      .filter((task) => normalizeSearchText(task.title, task.description).includes(query))
      .map(clone);
  }

  #replaceSearch(task) {
    this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(task.id);
    const insert = this.#connection.db.prepare('INSERT OR IGNORE INTO search_grams (gram, task_id) VALUES (?, ?)');
    for (const gram of createSearchIndexRecord(task).grams) insert.run(gram, task.id);
  }
}
```

**剩余 9 个方法在 Task 9 实现**：`permanentlyDelete`、`deleteCreated`、`createCategory`、`getCategory`、`listCategories`、`updateCategory`、`deleteCategoryAndMoveTasks`、`exportAll`、`replaceAll`。Task 9 直接在本类上补方法。

- [ ] **Step 5: 运行测试**

Run: `node --test tests/server/sqlite-task-repository.test.js`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add server/storage/sqlite/mappers.js server/storage/sqlite/task-repository.js tests/server/sqlite-task-repository.test.js
git commit -m "新增：SQLite 任务仓储核心查询"
```

---

### Task 9: SQLite 任务仓储（删除、分类、导入导出）

**Files:**
- Modify: `server/storage/sqlite/task-repository.js`
- Test: `tests/server/sqlite-task-repository.test.js`

**Interfaces:**
- Produces: 完成 `SqliteTaskRepository` 全部 24 个方法。

- [ ] **Step 1: 追加失败测试**

```js
test('SQLite 永久删除、分类迁移与 replaceAll', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    const repo = new SqliteTaskRepository({ connection });
    const category = await repo.createCategory({ id: 'c1', name: '销售' });
    const task = { ...createTask({ title: '报价' }, NOW, 't1'), categoryId: category.id };
    await repo.create(task, EVENT('e1', 't1'));
    const moved = await repo.deleteCategoryAndMoveTasks('c1', null, {
      updatedAt: NOW,
      createEvent: (item) => ({ id: `m-${item.id}`, taskId: item.id, type: 'EDIT', occurredAt: NOW, detail: { fromCategoryId: 'c1', toCategoryId: null } }),
    });
    assert.equal(moved.length, 1);
    assert.equal((await repo.get('t1')).categoryId, null);

    await repo.replaceAll({ tasks: [task], categories: [], events: [EVENT('e2', 't1')], tags: [], recurringTemplates: [] });
    assert.equal((await repo.get('t1')).title, '报价');
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/sqlite-task-repository.test.js`
Expected: FAIL，`deleteCategoryAndMoveTasks` 不存在。

- [ ] **Step 3: 补删除与分类方法**

```js
  async permanentlyDelete(id, expectedRevision) {
    assertRevision(expectedRevision);
    return withTransaction(this.#connection, async () => {
      const row = this.#one('SELECT data FROM tasks WHERE id = ?', [id]);
      if (row === undefined || JSON.parse(row.data).revision !== expectedRevision) throw new ConflictError(id);
      const current = taskFromRow(row);
      if (current.trashedAt === null) throw new ValidationError('只能永久删除回收站中的任务');
      if (this.#one('SELECT id FROM tasks WHERE parentId = ? LIMIT 1', [id]) !== undefined) {
        throw new ValidationError('请先删除子任务后再永久删除父任务');
      }
      this.#connection.db.prepare('DELETE FROM events WHERE taskId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM task_resources WHERE taskId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(id);
      this.#connection.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      return clone(current);
    });
  }

  async deleteCreated(id, expectedRevision) {
    assertRevision(expectedRevision);
    return withTransaction(this.#connection, async () => {
      const row = this.#one('SELECT data FROM tasks WHERE id = ?', [id]);
      if (row === undefined || JSON.parse(row.data).revision !== expectedRevision) throw new ConflictError(id);
      const current = taskFromRow(row);
      if (current.lifecycle !== 'todo' || current.trashedAt !== null) {
        throw new ValidationError('只能撤销尚未开始的任务创建');
      }
      this.#connection.db.prepare('DELETE FROM events WHERE taskId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(id);
      this.#connection.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      return clone(current);
    });
  }

  async createCategory(category) {
    try {
      this.#connection.db.prepare('INSERT INTO categories (id, data) VALUES (?, ?)')
        .run(category.id, JSON.stringify(category));
    } catch (error) {
      throw asConstraintError(error, `分类 ${category.id} 已存在`);
    }
    return clone(category);
  }

  async getCategory(id) {
    const row = this.#one('SELECT data FROM categories WHERE id = ?', [id]);
    return row === undefined ? undefined : clone(JSON.parse(row.data));
  }

  async listCategories() {
    return this.#rows('SELECT data FROM categories ORDER BY id ASC').map((row) => clone(JSON.parse(row.data)));
  }

  async updateCategory(category) {
    const row = this.#one('SELECT id FROM categories WHERE id = ?', [category.id]);
    if (row === undefined) throw new ValidationError(`分类 ${category.id} 不存在`);
    this.#connection.db.prepare('UPDATE categories SET data = ? WHERE id = ?')
      .run(JSON.stringify(category), category.id);
    return clone(category);
  }

  async deleteCategoryAndMoveTasks(categoryId, destinationCategoryId, { updatedAt, createEvent }) {
    if (typeof createEvent !== 'function') throw new ValidationError('分类迁移需要事件创建函数');
    return withTransaction(this.#connection, async () => {
      const category = await this.getCategory(categoryId);
      const destination = destinationCategoryId === null ? null : await this.getCategory(destinationCategoryId);
      if (category === undefined || (destinationCategoryId !== null && destination === undefined)) {
        throw new ValidationError('分类不存在');
      }
      const rows = this.#rows('SELECT data FROM tasks WHERE categoryId = ? ORDER BY id ASC', [categoryId]);
      const migrations = [];
      for (const row of rows) {
        const current = taskFromRow(row);
        const task = { ...current, categoryId: destinationCategoryId, updatedAt, revision: current.revision + 1 };
        validateTask(task);
        const event = createEvent(task);
        const taskRow = taskToRow(task);
        this.#connection.db.prepare(`UPDATE tasks SET data=?, categoryId=? WHERE id=?`)
          .run(taskRow.data, taskRow.categoryId, taskRow.id);
        const eventRow = eventToRow(event);
        this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
          .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
        this.#replaceSearch(task);
        migrations.push({ task: clone(task), event: clone(event) });
      }
      this.#connection.db.prepare('DELETE FROM categories WHERE id = ?').run(categoryId);
      return migrations;
    });
  }
```

- [ ] **Step 4: 补导出与替换**

```js
  async exportAll() {
    return clone({
      tasks: this.#rows('SELECT data FROM tasks ORDER BY id ASC').map(taskFromRow),
      categories: this.#rows('SELECT data FROM categories ORDER BY id ASC').map((row) => JSON.parse(row.data)),
      events: this.#rows('SELECT data FROM events ORDER BY id ASC').map(eventFromRow),
      tags: this.#rows('SELECT data FROM tags ORDER BY id ASC').map((row) => JSON.parse(row.data)),
      recurringTemplates: this.#rows('SELECT data FROM recurring_templates ORDER BY id ASC').map((row) => JSON.parse(row.data)),
    });
  }

  async replaceAll(snapshot) {
    if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new ValidationError('snapshot 必须是对象');
    }
    const tasks = (snapshot.tasks ?? []).map((task) => { validateTask(task); return task; });
    const taskIds = new Set(tasks.map((task) => task.id));
    if ((snapshot.events ?? []).some((event) => !taskIds.has(event.taskId))) {
      throw new ValidationError('event.taskId 必须引用快照中的任务');
    }
    return withTransaction(this.#connection, async () => {
      for (const table of ['tasks', 'categories', 'events', 'tags', 'recurring_templates', 'search_grams']) {
        this.#connection.db.exec(`DELETE FROM ${table}`);
      }
      for (const task of tasks) {
        const row = taskToRow(task);
        this.#connection.db.prepare(`INSERT INTO tasks
          (id, data, tagIds, scheduledDate, lifecycle, completedAt, createdAt, categoryId, trashedAt, parentId, seriesId, occurrenceKey)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          row.id, row.data, row.tagIds, row.scheduledDate, row.lifecycle, row.completedAt,
          row.createdAt, row.categoryId, row.trashedAt, row.parentId, row.seriesId, row.occurrenceKey,
        );
        this.#replaceSearch(task);
      }
      for (const category of snapshot.categories ?? []) {
        this.#connection.db.prepare('INSERT INTO categories (id, data) VALUES (?, ?)')
          .run(category.id, JSON.stringify(category));
      }
      for (const event of snapshot.events ?? []) {
        const row = eventToRow(event);
        this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
          .run(row.id, row.taskId, row.occurredAt, row.data);
      }
      for (const tag of snapshot.tags ?? []) {
        this.#connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
          .run(tag.id, tag.name, JSON.stringify(tag));
      }
      for (const template of snapshot.recurringTemplates ?? []) {
        this.#connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
          .run(template.id, template.active === true ? 1 : 0, JSON.stringify(template));
      }
    });
  }
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/server/sqlite-task-repository.test.js`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add server/storage/sqlite/task-repository.js tests/server/sqlite-task-repository.test.js
git commit -m "新增：SQLite 任务删除、分类迁移与整库替换"
```

---

### Task 10: SQLite 标签、模板与设置仓储

**Files:**
- Create: `server/storage/sqlite/tag-repository.js`
- Create: `server/storage/sqlite/template-repository.js`
- Create: `server/storage/sqlite/settings-repository.js`
- Create: `server/storage/sqlite/index.js`
- Test: `tests/server/sqlite-support-repositories.test.js`

**Interfaces:**
- Produces: `createSqliteRepositories({ connection })` 返回 `{ tasks, tags, templates, resources, settings }`（resources 在 Task 11 接入）。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { SqliteTaskRepository } from '../../server/storage/sqlite/task-repository.js';
import { SqliteTagRepository } from '../../server/storage/sqlite/tag-repository.js';
import { SqliteTemplateRepository } from '../../server/storage/sqlite/template-repository.js';
import { SqliteSettingsRepository } from '../../server/storage/sqlite/settings-repository.js';
import { createTask } from '../../src/domain/task.js';

const NOW = '2026-12-03T08:00:00.000Z';

test('标签唯一名、删除去关联；模板与设置往返', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    const tags = new SqliteTagRepository({ connection });
    await tags.create({ id: 't1', name: '客户', createdAt: NOW, updatedAt: NOW });
    await assert.rejects(
      () => tags.create({ id: 't2', name: '客户', createdAt: NOW, updatedAt: NOW }),
      (error) => error.name === 'ConstraintError',
    );

    const taskRepository = new SqliteTaskRepository({ connection });
    const templates = new SqliteTemplateRepository({ connection, taskRepository });
    await templates.createWithTask(
      {
        id: 'r1', active: true, title: '周报', scheduledDate: '2026-12-03',
        recurrence: { frequency: 'daily', interval: 1 }, createdAt: NOW, updatedAt: NOW,
      },
      createTask({ title: '周报' }, NOW, 'task1'),
      { id: 'e1', taskId: 'task1', type: 'CREATE', occurredAt: NOW, detail: null },
    );
    assert.equal((await templates.get('r1')).title, '周报');
    await assert.rejects(
      () => templates.update({
        id: 'missing', active: true, title: '周报', scheduledDate: '2026-12-03',
        recurrence: { frequency: 'daily', interval: 1 }, createdAt: NOW, updatedAt: NOW,
      }),
      (error) => error.name === 'ValidationError',
    );
    await templates.update({ ...(await templates.get('r1')), title: '日报' });
    assert.equal((await templates.get('r1')).title, '日报');

    const settings = new SqliteSettingsRepository({ connection });
    await settings.saveSettings({ theme: 'dark' });
    assert.deepEqual(await settings.getSettings(), { theme: 'dark' });
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/sqlite-support-repositories.test.js`
Expected: FAIL。

- [ ] **Step 3: 实现标签仓储**

```js
import { ValidationError } from '../../../src/domain/errors.js';
import { createTaskEvent } from '../../../src/domain/task-event.js';
import { validateTask } from '../../../src/domain/task.js';
import { createSearchIndexRecord } from '../../../src/data/search-index.js';
import { withTransaction } from './connection.js';
import { eventToRow, taskFromRow, taskToRow } from './mappers.js';

function clone(value) { return structuredClone(value); }

export class SqliteTagRepository {
  #connection;
  constructor({ connection }) { this.#connection = connection; }

  async create(tag) {
    try {
      this.#connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
        .run(tag.id, tag.name.trim(), JSON.stringify({ ...tag, name: tag.name.trim() }));
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) {
        const conflict = new Error('标签名称已存在');
        conflict.name = 'ConstraintError';
        throw conflict;
      }
      throw error;
    }
    return clone({ ...tag, name: tag.name.trim() });
  }

  async get(id) {
    const row = this.#connection.db.prepare('SELECT data FROM tags WHERE id = ?').get(id);
    return row === undefined ? undefined : clone(JSON.parse(row.data));
  }

  async list() {
    return this.#connection.db.prepare('SELECT data FROM tags ORDER BY id ASC').all()
      .map((row) => clone(JSON.parse(row.data)));
  }

  async update(tag) {
    const current = this.#connection.db.prepare('SELECT id FROM tags WHERE id = ?').get(tag.id);
    if (current === undefined) throw new ValidationError(`标签 ${tag.id} 不存在`);
    try {
      this.#connection.db.prepare('UPDATE tags SET name = ?, data = ? WHERE id = ?')
        .run(tag.name.trim(), JSON.stringify({ ...tag, name: tag.name.trim() }), tag.id);
    } catch (error) {
      if (String(error.message).includes('UNIQUE')) {
        const conflict = new Error('标签名称已存在');
        conflict.name = 'ConstraintError';
        throw conflict;
      }
      throw error;
    }
    return clone({ ...tag, name: tag.name.trim() });
  }

  async deleteAndDetach(id, { updatedAt, createEvent }) {
    if (typeof createEvent !== 'function') throw new ValidationError('删除标签需要事件创建函数');
    return withTransaction(this.#connection, async () => {
      const tag = await this.get(id);
      if (tag === undefined) throw new ValidationError(`标签 ${id} 不存在`);
      const rows = this.#connection.db.prepare(`
        SELECT data FROM tasks
        WHERE EXISTS (SELECT 1 FROM json_each(tasks.tagIds) WHERE json_each.value = ?)
        ORDER BY id ASC`).all(id);
      for (const row of rows) {
        const current = taskFromRow(row);
        const task = { ...current, tagIds: current.tagIds.filter((tagId) => tagId !== id), updatedAt, revision: current.revision + 1 };
        validateTask(task);
        const event = createTaskEvent(createEvent(task));
        const taskRow = taskToRow(task);
        this.#connection.db.prepare('UPDATE tasks SET data = ?, tagIds = ? WHERE id = ?')
          .run(taskRow.data, taskRow.tagIds, taskRow.id);
        const eventRow = eventToRow(event);
        this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
          .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
        this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(task.id);
        const insert = this.#connection.db.prepare('INSERT OR IGNORE INTO search_grams (gram, task_id) VALUES (?, ?)');
        for (const gram of createSearchIndexRecord(task).grams) insert.run(gram, task.id);
      }
      this.#connection.db.prepare('DELETE FROM tags WHERE id = ?').run(id);
    });
  }
}
```

- [ ] **Step 4: 实现模板与设置仓储**

`template-repository.js`：

```js
import { ValidationError } from '../../../src/domain/errors.js';
import { validateRecurringTemplate } from '../../../src/domain/recurring-template.js';
import { createTaskEvent } from '../../../src/domain/task-event.js';
import { withTransaction } from './connection.js';

function clone(value) { return structuredClone(value); }

export class SqliteTemplateRepository {
  #connection;
  #taskRepository;
  constructor({ connection, taskRepository }) { this.#connection = connection; this.#taskRepository = taskRepository; }

  async createWithTask(template, task, event) {
    validateRecurringTemplate(template);
    const eventToSave = createTaskEvent(event);
    if (eventToSave.taskId !== task.id) throw new TypeError('event.taskId 必须与任务一致');
    if (this.#connection.db.prepare('SELECT id FROM recurring_templates WHERE id = ?').get(template.id) !== undefined) {
      const error = new Error(`重复模板 ${template.id} 已存在`);
      error.name = 'ConstraintError';
      throw error;
    }
    return withTransaction(this.#connection, async () => {
      await this.#taskRepository.create(task, eventToSave);
      this.#connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
        .run(template.id, template.active === true ? 1 : 0, JSON.stringify(template));
      return { template: clone(template), task: clone(task) };
    });
  }

  async get(id) {
    const row = this.#connection.db.prepare('SELECT data FROM recurring_templates WHERE id = ?').get(id);
    return row === undefined ? undefined : clone(JSON.parse(row.data));
  }

  async list() {
    return this.#connection.db.prepare('SELECT data FROM recurring_templates ORDER BY id ASC').all()
      .map((row) => clone(JSON.parse(row.data)));
  }

  async update(template) {
    validateRecurringTemplate(template);
    const current = this.#connection.db.prepare('SELECT id FROM recurring_templates WHERE id = ?').get(template.id);
    if (current === undefined) throw new ValidationError(`模板 ${template.id} 不存在`);
    this.#connection.db.prepare('UPDATE recurring_templates SET active = ?, data = ? WHERE id = ?')
      .run(template.active === true ? 1 : 0, JSON.stringify(template), template.id);
    return clone(template);
  }

  async exportAll() { return { templates: await this.list() }; }
}
```

注意：`template-repository.js` 的 `withTransaction` 从 `./connection.js` 导入，与任务仓储使用同一连接的事务作用域。

`settings-repository.js`：

```js
import { ValidationError } from '../../../src/domain/errors.js';

function assertNoTaskArray(value) {
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'tasks' && Array.isArray(child)) throw new TypeError('任务数据必须保存到 SQLite，不能保存到设置');
    assertNoTaskArray(child);
  }
}

export class SqliteSettingsRepository {
  #connection;
  constructor({ connection }) { this.#connection = connection; }

  #read(key) {
    const row = this.#connection.db.prepare('SELECT value FROM app_state WHERE key = ?').get(key);
    return row === undefined ? undefined : JSON.parse(row.value);
  }

  #write(key, value) {
    assertNoTaskArray(value);
    this.#connection.db.prepare('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)')
      .run(key, JSON.stringify(value));
    return structuredClone(value);
  }

  async getSettings() { return this.#read('settings'); }
  async saveSettings(settings) { return this.#write('settings', settings); }
  async getMetadata() { return this.#read('metadata'); }
  async saveMetadata(metadata) { return this.#write('metadata', metadata); }
}
```

- [ ] **Step 5: 汇总工厂**

`server/storage/sqlite/index.js`：

```js
import { SqliteTaskRepository } from './task-repository.js';
import { SqliteTagRepository } from './tag-repository.js';
import { SqliteTemplateRepository } from './template-repository.js';
import { SqliteSettingsRepository } from './settings-repository.js';
import { SqliteResourceRepository } from './resource-repository.js';

export function createSqliteRepositories({ connection }) {
  const tasks = new SqliteTaskRepository({ connection });
  return {
    tasks,
    tags: new SqliteTagRepository({ connection }),
    templates: new SqliteTemplateRepository({ connection, taskRepository: tasks }),
    resources: new SqliteResourceRepository({ connection }),
    settings: new SqliteSettingsRepository({ connection }),
  };
}
```

- [ ] **Step 6: 运行测试**

Run: `node --test tests/server/sqlite-support-repositories.test.js`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add server/storage/sqlite/tag-repository.js server/storage/sqlite/template-repository.js server/storage/sqlite/settings-repository.js server/storage/sqlite/index.js tests/server/sqlite-support-repositories.test.js
git commit -m "新增：SQLite 标签、模板与设置仓储"
```

---

### Task 11: SQLite 资料仓储与 Blob

**Files:**
- Create: `server/storage/sqlite/resource-repository.js`
- Test: `tests/server/sqlite-resource-repository.test.js`
- Test: `tests/contract/sqlite.test.js`

**Interfaces:**
- Produces: `SqliteResourceRepository`，实现 11 个方法；Blob 存 `resource_blobs.blob`。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { SqliteResourceRepository } from '../../server/storage/sqlite/resource-repository.js';

const NOW = '2026-12-03T08:00:00.000Z';

test('资料副本往返与 metadata 形状', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-'));
  const connection = await openDatabase({ dataDir });
  try {
    const repo = new SqliteResourceRepository({ connection });
    const resource = {
      id: 'r1', type: 'snippet', title: '片段', note: '', url: null, fileName: null,
      mimeType: 'text/plain', size: 5, content: 'hello', storageMode: 'copy', revision: 0,
      createdAt: NOW, updatedAt: NOW, blob: new Blob(['hello'], { type: 'text/plain' }), copyIncluded: false,
    };
    await repo.create(resource);
    assert.equal((await repo.get('r1')).blob, null);
    assert.equal((await repo.get('r1')).copyIncluded, false);
    const withBlob = await repo.get('r1', { includeBlob: true });
    assert.equal(await withBlob.blob.text(), 'hello');
  } finally {
    connection.db.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/sqlite-resource-repository.test.js`
Expected: FAIL。

- [ ] **Step 3: 实现仓储**

```js
import { ConflictError, ValidationError } from '../../../src/domain/errors.js';
import { validateResource } from '../../../src/domain/resource.js';
import { withTransaction } from './connection.js';

function clone(value) { return structuredClone(value); }

function metadata(resource) {
  const copy = clone(resource);
  copy.blob = null;
  copy.copyIncluded = resource.storageMode === 'copy' ? false : null;
  return copy;
}

export class SqliteResourceRepository {
  #connection;
  constructor({ connection }) { this.#connection = connection; }

  #fromRow(row) { return JSON.parse(row.data); }

  async create(resource) {
    validateResource(resource);
    return withTransaction(this.#connection, async () => {
      try {
        this.#connection.db.prepare('INSERT INTO resources (id, type, updatedAt, storageMode, data) VALUES (?, ?, ?, ?, ?)')
          .run(resource.id, resource.type, resource.updatedAt, resource.storageMode ?? null, JSON.stringify(metadata(resource)));
      } catch (error) {
        const conflict = new Error(`资料 ${resource.id} 已存在`);
        conflict.name = 'ConstraintError';
        throw conflict;
      }
      if (resource.blob instanceof Blob) {
        const bytes = new Uint8Array(await resource.blob.arrayBuffer());
        this.#connection.db.prepare('INSERT INTO resource_blobs (id, blob) VALUES (?, ?)').run(resource.id, bytes);
      }
      return clone(resource);
    });
  }

  async get(id, { includeBlob = false } = {}) {
    const row = this.#connection.db.prepare('SELECT data FROM resources WHERE id = ?').get(id);
    if (row === undefined) return undefined;
    const resource = this.#fromRow(row);
    if (!includeBlob) return clone(resource);
    const blobRow = this.#connection.db.prepare('SELECT blob FROM resource_blobs WHERE id = ?').get(id);
    return clone({
      ...resource,
      blob: blobRow === undefined ? null : new Blob([blobRow.blob], { type: resource.mimeType ?? '' }),
    });
  }

  async update(resource, expectedRevision = resource.revision - 1) {
    validateResource(resource);
    return withTransaction(this.#connection, async () => {
      const row = this.#connection.db.prepare('SELECT data FROM resources WHERE id = ?').get(resource.id);
      if (row === undefined) throw new ValidationError(`资料 ${resource.id} 不存在`);
      if (JSON.parse(row.data).revision !== expectedRevision) throw new ConflictError(resource.id);
      this.#connection.db.prepare('UPDATE resources SET type=?, updatedAt=?, storageMode=?, data=? WHERE id=?')
        .run(resource.type, resource.updatedAt, resource.storageMode ?? null, JSON.stringify(metadata(resource)), resource.id);
      if (resource.blob instanceof Blob) {
        const bytes = new Uint8Array(await resource.blob.arrayBuffer());
        this.#connection.db.prepare('INSERT OR REPLACE INTO resource_blobs (id, blob) VALUES (?, ?)').run(resource.id, bytes);
      } else {
        this.#connection.db.prepare('DELETE FROM resource_blobs WHERE id = ?').run(resource.id);
      }
      return clone(resource);
    });
  }

  async list({ type = null, text = null, unattachedOnly = false } = {}) {
    const rows = this.#connection.db.prepare('SELECT data FROM resources ORDER BY id ASC').all().map((row) => this.#fromRow(row));
    const attached = new Set(this.#connection.db.prepare('SELECT resourceId FROM task_resources').all().map((row) => row.resourceId));
    const normalized = typeof text === 'string' ? text.trim().toLowerCase() : '';
    return rows
      .filter((resource) => type === null || resource.type === type)
      .filter((resource) => !unattachedOnly || !attached.has(resource.id))
      .filter((resource) => normalized.length === 0 || [resource.title, resource.note, resource.url, resource.fileName, resource.content]
        .filter(Boolean).some((value) => value.toLowerCase().includes(normalized)))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
      .map(clone);
  }

  async attachTask(taskId, resourceId) {
    return withTransaction(this.#connection, async () => {
      if (this.#connection.db.prepare('SELECT id FROM tasks WHERE id = ?').get(taskId) === undefined) throw new ValidationError(`任务 ${taskId} 不存在`);
      if (this.#connection.db.prepare('SELECT id FROM resources WHERE id = ?').get(resourceId) === undefined) throw new ValidationError(`资料 ${resourceId} 不存在`);
      const existing = this.#connection.db.prepare('SELECT 1 AS ok FROM task_resources WHERE taskId = ? AND resourceId = ?').get(taskId, resourceId);
      if (existing === undefined) {
        const count = this.#connection.db.prepare('SELECT COUNT(*) AS count FROM task_resources WHERE taskId = ?').get(taskId).count;
        this.#connection.db.prepare('INSERT INTO task_resources (taskId, resourceId, position, createdAt) VALUES (?, ?, ?, ?)')
          .run(taskId, resourceId, count, new Date().toISOString());
      }
    });
  }

  async detachTask(taskId, resourceId) {
    this.#connection.db.prepare('DELETE FROM task_resources WHERE taskId = ? AND resourceId = ?').run(taskId, resourceId);
  }

  async listForTask(taskId) {
    return this.#connection.db.prepare(`
      SELECT resources.data FROM task_resources
      JOIN resources ON resources.id = task_resources.resourceId
      WHERE task_resources.taskId = ?
      ORDER BY task_resources.position ASC, task_resources.resourceId ASC`).all(taskId)
      .map((row) => clone(this.#fromRow(row)));
  }

  async listTaskIds(resourceId) {
    return this.#connection.db.prepare(`
      SELECT taskId FROM task_resources WHERE resourceId = ?
      ORDER BY position ASC, taskId ASC`).all(resourceId).map((row) => row.taskId);
  }

  async delete(id) {
    return withTransaction(this.#connection, async () => {
      const row = this.#connection.db.prepare('SELECT data FROM resources WHERE id = ?').get(id);
      if (row === undefined) throw new ValidationError(`资料 ${id} 不存在`);
      this.#connection.db.prepare('DELETE FROM task_resources WHERE resourceId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM resource_blobs WHERE id = ?').run(id);
      this.#connection.db.prepare('DELETE FROM resources WHERE id = ?').run(id);
    });
  }

  async exportAll({ includeBlobs = false } = {}) {
    const resources = this.#connection.db.prepare('SELECT data FROM resources ORDER BY id ASC').all()
      .map((row) => this.#fromRow(row));
    const withBlobs = includeBlobs ? resources.map((resource) => {
      const blob = this.#connection.db.prepare('SELECT blob FROM resource_blobs WHERE id = ?').get(resource.id);
      return { ...resource, blob: blob === undefined ? null : new Blob([blob.blob], { type: resource.mimeType ?? '' }) };
    }) : resources;
    return clone({
      resources: withBlobs,
      taskResources: this.#connection.db.prepare('SELECT taskId, resourceId, position, createdAt FROM task_resources ORDER BY taskId ASC, resourceId ASC').all(),
    });
  }

  async replaceAll(snapshot) {
    const resources = snapshot.resources ?? [];
    for (const resource of resources) validateResource(resource);
    return withTransaction(this.#connection, async () => {
      for (const table of ['resources', 'task_resources', 'resource_blobs']) this.#connection.db.exec(`DELETE FROM ${table}`);
      for (const resource of resources) {
        this.#connection.db.prepare('INSERT INTO resources (id, type, updatedAt, storageMode, data) VALUES (?, ?, ?, ?, ?)')
          .run(resource.id, resource.type, resource.updatedAt, resource.storageMode ?? null, JSON.stringify(metadata(resource)));
        if (resource.blob instanceof Blob) {
          const bytes = new Uint8Array(await resource.blob.arrayBuffer());
          this.#connection.db.prepare('INSERT INTO resource_blobs (id, blob) VALUES (?, ?)').run(resource.id, bytes);
        }
      }
      for (const relation of snapshot.taskResources ?? []) {
        this.#connection.db.prepare('INSERT INTO task_resources (taskId, resourceId, position, createdAt) VALUES (?, ?, ?, ?)')
          .run(relation.taskId, relation.resourceId, relation.position, relation.createdAt);
      }
    });
  }
}
```

- [ ] **Step 4: 接入 SQLite 契约套件**

新建 `tests/contract/sqlite.test.js`：

```js
import { after } from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { openDatabase } from '../../server/storage/sqlite/connection.js';
import { createSqliteRepositories } from '../../server/storage/sqlite/index.js';
import { registerRepositoryContract } from './repository-suite.js';

const opened = [];
const directories = [];

after(async () => {
  for (const connection of opened) connection.db.close();
  for (const directory of directories) await rm(directory, { recursive: true, force: true });
});

registerRepositoryContract({
  label: 'SQLite',
  createRepositories: async () => {
    const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-contract-'));
    directories.push(dataDir);
    const connection = await openDatabase({ dataDir });
    opened.push(connection);
    return createSqliteRepositories({ connection });
  },
});
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/server/sqlite-resource-repository.test.js tests/contract/sqlite.test.js`
Expected: PASS。契约套件失败时修 SQLite 实现，不在套件里放宽断言。

- [ ] **Step 6: 提交**

```bash
git add server/storage/sqlite/resource-repository.js tests/server/sqlite-resource-repository.test.js tests/contract/sqlite.test.js
git commit -m "新增：SQLite 资料仓储与文件副本"
```

### Task 12: HTTP 核心服务器（安全、静态资源、配置）

**Files:**
- Create: `server/http/server.js`
- Create: `server/http/errors.js`
- Test: `tests/server/http-server.test.js`

**Interfaces:**
- Produces: `createHttpServer({ repositories, version, staticRoot, commandHandler })` 返回 `{ server, token, url, close }`。
- `commandHandler({ repo, method, args })` 由 Task 13 提供。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { request } from 'node:http';

import { fileURLToPath } from 'node:url';

import { createHttpServer } from '../../server/http/server.js';

const staticRoot = fileURLToPath(new URL('../../src/', import.meta.url));

async function get(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('配置下发 token、静态资源、Host/Origin/路径防护', async () => {
  const instance = createHttpServer({
    repositories: {},
    version: '1.10.0',
    staticRoot,
    commandHandler: async () => null,
  });
  await new Promise((resolve) => instance.server.listen(0, '127.0.0.1', resolve));
  const { port } = instance.server.address();
  const base = `http://127.0.0.1:${port}`;
  try {
    const config = await get(`${base}/api/v1/config`);
    assert.equal(config.status, 200);
    const payload = JSON.parse(config.body);
    assert.equal(payload.version, '1.10.0');
    assert.ok(payload.token.length > 20);

    const page = await get(`${base}/dashboard/`);
    assert.equal(page.status, 200);
    assert.match(page.headers['content-security-policy'], /default-src 'self'/);

    assert.equal((await get(`${base}/api/v1/config`, { Host: 'evil.example' })).status, 403);
    assert.equal((await get(`${base}/dashboard/../manifest.json`)).status, 404);
  } finally {
    await instance.close();
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/http-server.test.js`
Expected: FAIL。

- [ ] **Step 3: 写 errors.js 与 blob.js**

```js
const MAP = {
  ValidationError: ['VALIDATION', 400],
  TransitionError: ['TRANSITION', 400],
  ConstraintError: ['CONSTRAINT', 409],
  ConflictError: ['CONFLICT', 409],
  TypeError: ['VALIDATION', 400],
};

export function toHttpError(error) {
  if (error?.status === 413) {
    return {
      status: 413,
      body: { ok: false, error: { name: 'PayloadTooLarge', code: 'TOO_LARGE', message: '请求体过大' } },
    };
  }
  const [code, status] = MAP[error?.name] ?? ['INTERNAL', 500];
  return {
    status,
    body: {
      ok: false,
      error: {
        name: error?.name ?? 'Error',
        code,
        message: status === 500 ? '服务器内部错误' : (error?.message ?? '请求失败'),
        taskId: error?.taskId,
        entityId: error?.entityId ?? error?.taskId,
        entityType: error?.entityType,
      },
    },
  };
}
```

`server/http/blob.js`（只处理资料相关参数，不做全量递归）：

```js
export function decodeBlob(value) {
  if (value?.__worktodoBlob !== true) return value;
  return new Blob([Buffer.from(value.base64, 'base64')], { type: value.mimeType ?? '' });
}

export async function encodeBlob(blob) {
  if (!(blob instanceof Blob)) return blob;
  return {
    __worktodoBlob: true,
    mimeType: blob.type,
    base64: Buffer.from(await blob.arrayBuffer()).toString('base64'),
  };
}

export function decodeCommandArgs(repo, method, args) {
  if (repo !== 'resources' || !['create', 'update'].includes(method)) return args;
  return args.map((arg, index) => (
    index === 0 && arg !== null && typeof arg === 'object' && arg.blob != null
      ? { ...arg, blob: decodeBlob(arg.blob) }
      : arg
  ));
}

export async function encodeCommandResult(repo, method, result) {
  if (repo !== 'resources' || result === null || result === undefined) return result;
  if (['create', 'update', 'get'].includes(method)) {
    return result.blob instanceof Blob ? { ...result, blob: await encodeBlob(result.blob) } : result;
  }
  if (method === 'listForTask') {
    return Promise.all(result.map(async (item) => (
      item.blob instanceof Blob ? { ...item, blob: await encodeBlob(item.blob) } : item
    )));
  }
  return result;
}
```

- [ ] **Step 4: 写 server.js**

```js
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { toHttpError } from './errors.js';
import { decodeCommandArgs, encodeCommandResult } from './blob.js';

const STATIC_PREFIXES = ['/dashboard/', '/domain/', '/services/', '/shared/', '/styles/', '/data/', '/web/'];
const MIME = new Map([
  ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.svg', 'image/svg+xml'],
]);
const CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

function send(res, status, body, headers = {}) {
  res.writeHead(status, { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', ...headers });
  res.end(body);
}

function json(res, status, value, headers = {}) {
  send(res, status, JSON.stringify(value), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        const error = new Error('请求体过大');
        error.status = 413;
        reject(error);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function hostAllowed(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`;
}

function originAllowed(origin, port) {
  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}` || origin === `http://[::1]:${port}`;
}

export function createHttpServer({ repositories, version, staticRoot, commandHandler }) {
  const token = randomBytes(32).toString('base64url');
  let listeningPort = null;
  const server = createServer(async (req, res) => {
    try {
      const port = listeningPort ?? server.address()?.port;
      const host = req.headers.host ?? '';
      if (!hostAllowed(host, port)) {
        json(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: 'Host 不被允许' } });
        return;
      }
      const origin = req.headers.origin;
      if (origin !== undefined && !originAllowed(origin, port)) {
        json(res, 403, { ok: false, error: { code: 'FORBIDDEN', message: 'Origin 不被允许' } });
        return;
      }
      const url = new URL(req.url, `http://127.0.0.1:${port}`);
      let pathname;
      try {
        pathname = decodeURIComponent(url.pathname);
      } catch {
        json(res, 400, { ok: false, error: { code: 'VALIDATION', message: '请求路径无效' } });
        return;
      }

      if (pathname === '/') {
        send(res, 302, '', { Location: '/dashboard/' });
        return;
      }
      if (pathname === '/api/v1/config' && req.method === 'GET') {
        json(res, 200, { version, token, mode: 'web' });
        return;
      }
      if (pathname === '/api/v1/data') {
        if (req.method !== 'POST') { json(res, 405, { ok: false, error: { code: 'METHOD', message: '只支持 POST' } }); return; }
        if (req.headers['x-worktodo-token'] !== token) { json(res, 401, { ok: false, error: { code: 'UNAUTHORIZED', message: '令牌无效' } }); return; }
        if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) {
          json(res, 415, { ok: false, error: { code: 'CONTENT_TYPE', message: '需要 application/json' } }); return;
        }
        let raw;
        let body;
        try {
          raw = await readBody(req, 32 * 1024 * 1024);
          body = JSON.parse(raw);
        } catch (error) {
          if (error?.status === 413) throw error;
          json(res, 400, { ok: false, error: { code: 'VALIDATION', message: '请求体不是合法 JSON' } });
          return;
        }
        const hasBlob = raw.includes('"__worktodoBlob":true');
        if (!hasBlob && Buffer.byteLength(raw) > 1024 * 1024) {
          json(res, 413, { ok: false, error: { code: 'TOO_LARGE', message: '不含资料副本的请求不能超过 1MB' } });
          return;
        }
        if (typeof body?.repo !== 'string' || typeof body?.method !== 'string' || !Array.isArray(body?.args)) {
          json(res, 400, { ok: false, error: { code: 'VALIDATION', message: '请求格式错误' } }); return;
        }
        const args = decodeCommandArgs(body.repo, body.method, body.args);
        const result = await commandHandler({ repo: body.repo, method: body.method, args });
        const payload = result === undefined ? null : await encodeCommandResult(body.repo, body.method, result);
        json(res, 200, { ok: true, result: payload });
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        json(res, 405, { ok: false, error: { code: 'METHOD', message: '只支持 GET/HEAD' } });
        return;
      }
      if (!STATIC_PREFIXES.some((prefix) => pathname.startsWith(prefix))) {
        send(res, 404, 'Not found');
        return;
      }
      const relative = pathname === '/dashboard/' ? 'dashboard/index.html' : pathname.slice(1);
      if (relative.includes('..') || relative.includes('\0')) { send(res, 404, 'Not found'); return; }
      const file = path.resolve(staticRoot, relative);
      if (!file.startsWith(path.resolve(staticRoot) + path.sep)) { send(res, 404, 'Not found'); return; }
      const data = await readFile(file);
      const type = MIME.get(path.extname(file)) ?? 'application/octet-stream';
      const cache = file.endsWith('.html') ? 'no-store' : 'no-cache';
      res.writeHead(200, {
        'Content-Type': type,
        'Content-Length': data.length,
        'Cache-Control': cache,
        'Content-Security-Policy': CSP,
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'no-referrer',
      });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      if (error?.code === 'ENOENT') {
        send(res, 404, 'Not found');
        return;
      }
      const mapped = toHttpError(error);
      if (mapped.status === 413) {
        json(res, 413, { ok: false, error: { code: 'TOO_LARGE', message: '请求体过大' } });
        return;
      }
      json(res, mapped.status, mapped.body);
    }
  });
  server.on('listening', () => { listeningPort = server.address()?.port ?? null; });
  return {
    server,
    token,
    url: null,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/server/http-server.test.js`
Expected: PASS。若 `server.address()` 在第一个请求前为 null，改成在 `listen` 后把 port 注入闭包；测试已先 `listen`，因此可用。

- [ ] **Step 6: 提交**

```bash
git add server/http/server.js server/http/errors.js server/http/blob.js tests/server/http-server.test.js
git commit -m "新增：HTTP 核心服务器与安全防护"
```

---

### Task 13: HTTP 仓储指令、事件工厂与服务器装配

**Files:**
- Create: `server/http/command.js`
- Create: `server/app.js`
- Create: `server/main.js`
- Test: `tests/server/http-command.test.js`

**Interfaces:**
- Produces: `createCommandHandler({ repositories, now, generateId })`；`createServerApp({ dataDir, version })` 返回 `{ instance, connection, repositories, services, close }`；`serve({ port, host, dataDir, open })`。
- Consumes: `createSqliteRepositories`、`withTransaction`、`createHttpServer`。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { createCommandHandler } from '../../server/http/command.js';

test('HTTP 指令拒绝非白名单方法，并为分类迁移生成事件', async () => {
  const calls = [];
  const handler = createCommandHandler({
    repositories: {
      tasks: {
        deleteCategoryAndMoveTasks: async (...args) => { calls.push(args); return []; },
        replaceAll: async () => { throw new Error('不应调用'); },
      },
    },
    now: () => '2026-12-03T08:00:00.000Z',
    generateId: () => 'generated',
  });
  await assert.rejects(() => handler({ repo: 'tasks', method: 'replaceAll', args: [{}] }), /不支持/);
  await handler({ repo: 'tasks', method: 'deleteCategoryAndMoveTasks', args: ['c1', null, {}] });
  assert.equal(calls.length, 1);
  assert.equal(typeof calls[0][2].createEvent, 'function');
  assert.equal(calls[0][2].updatedAt, '2026-12-03T08:00:00.000Z');
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/server/http-command.test.js`
Expected: FAIL。

- [ ] **Step 3: 写 command.js**

```js
import { HTTP_COMMAND_METHODS } from '../../src/data/contracts.js';
import { ValidationError } from '../../src/domain/errors.js';
import { createTaskEvent } from '../../src/domain/task-event.js';

export function createCommandHandler({ repositories, now = () => new Date().toISOString(), generateId }) {
  return async function handle({ repo, method, args }) {
    const key = `${repo}.${method}`;
    if (!HTTP_COMMAND_METHODS.has(key)) {
      throw new ValidationError(`不支持的仓储方法：${key}`);
    }
    const target = repositories[repo];
    if (target === undefined || typeof target[method] !== 'function') {
      throw new ValidationError(`不支持的仓储方法：${key}`);
    }
    if (key === 'tasks.deleteCategoryAndMoveTasks') {
      const [categoryId, destinationCategoryId, options = {}] = args;
      const updatedAt = options.updatedAt ?? now();
      return target[method](categoryId, destinationCategoryId, {
        updatedAt,
        createEvent: (task) => createTaskEvent({
          id: generateId(), taskId: task.id, type: 'EDIT', occurredAt: updatedAt,
          detail: { fromCategoryId: categoryId, toCategoryId: destinationCategoryId },
        }),
      });
    }
    if (key === 'tags.deleteAndDetach') {
      const [id, options = {}] = args;
      const updatedAt = options.updatedAt ?? now();
      return target[method](id, {
        updatedAt,
        createEvent: (task) => createTaskEvent({
          id: generateId(), taskId: task.id, type: 'EDIT', occurredAt: updatedAt,
          detail: { removedTagId: id },
        }),
      });
    }
    return target[method](...args);
  };
}

export { HTTP_COMMAND_METHODS };
```

- [ ] **Step 4: 写 app.js 与 main.js**

`server/app.js`：

```js
import { openDatabase, withTransaction } from './storage/sqlite/connection.js';
import { createSqliteRepositories } from './storage/sqlite/index.js';
import { createHttpServer } from './http/server.js';
import { createCommandHandler } from './http/command.js';
import { fileURLToPath } from 'node:url';
import { TaskService } from '../src/services/task-service.js';
import { SubtaskService } from '../src/services/subtask-service.js';
import { RecurringService } from '../src/services/recurring-service.js';
import { TaskQueryService } from '../src/services/task-query-service.js';
import { StatisticsService } from '../src/services/statistics-service.js';
import { SummaryService } from '../src/services/summary-service.js';
import { TagService } from '../src/services/tag-service.js';
import { ResourceService } from '../src/services/resource-service.js';
import { BackupService } from '../src/services/backup-service.js';
import { generateId } from '../src/shared/ids.js';

export async function createServerApp({ dataDir, version = '1.10.0' }) {
  const connection = await openDatabase({ dataDir, isServer: true });
  const repositories = createSqliteRepositories({ connection });
  const taskService = new TaskService(repositories.tasks);
  const subtaskService = new SubtaskService(taskService, repositories.tasks);
  const recurringService = new RecurringService({
    taskService, taskRepository: repositories.tasks,
    templateRepository: repositories.templates, subtaskService, generateId,
  });
  const query = new TaskQueryService(repositories.tasks);
  const statistics = new StatisticsService(repositories.tasks);
  const services = {
    taskService, subtaskService, recurringService, query, statistics,
    summaryService: new SummaryService({ statistics, query }),
    tagService: new TagService(repositories.tags),
    resourceService: new ResourceService(repositories.resources),
    backupService: new BackupService(repositories.tasks, {
      settingsRepository: repositories.settings,
      resourceRepository: repositories.resources,
      appVersion: version,
    }),
    repositories,
    withTransaction: (fn, mode) => withTransaction(connection, fn, mode),
  };
  const commandHandler = createCommandHandler({
    repositories, generateId, now: () => new Date().toISOString(),
  });
  const instance = createHttpServer({
    repositories,
    version,
    staticRoot: fileURLToPath(new URL('../src/', import.meta.url)),
    commandHandler,
  });
  return { instance, connection, repositories, services, close: async () => { await instance.close(); connection.db.close(); } };
}
```

`server/main.js`：

```js
#!/usr/bin/env node
import { parseArgs } from 'node:util';
import { mkdirSync } from 'node:fs';
import { spawn } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { createServerApp } from './app.js';
import { acquireServerLock } from './storage/sqlite/lock.js';

function defaultDataDir() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'WorkTodo');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'WorkTodo');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'worktodo');
}

export async function serve({ port = '4317', host = '127.0.0.1', dataDir, open = false } = {}) {
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error('P1 只支持回环地址');
  const resolvedDataDir = dataDir ?? process.env.WORKTODO_DATA_DIR ?? defaultDataDir();
  mkdirSync(resolvedDataDir, { recursive: true });
  const lock = acquireServerLock(resolvedDataDir);
  let app;
  try {
    app = await createServerApp({ dataDir: resolvedDataDir });
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(Number(port), host === 'localhost' ? '127.0.0.1' : host, resolve);
    });
    const actualPort = app.instance.server.address().port;
    const urlHost = host === '::1' ? '[::1]' : '127.0.0.1';
    const url = `http://${urlHost}:${actualPort}/`;
    process.stdout.write(`WORKTODO_LISTENING ${url}\n`);
    if (open) {
      const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
      const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
      spawn(command, args, { detached: true, stdio: 'ignore' }).unref();
    }
    await new Promise((resolve) => {
      const stop = async () => { await app.close(); lock.release(); resolve(); };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });
  } catch (error) {
    await app?.close().catch(() => {});
    lock.release();
    throw error;
  }
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'serve') {
    const { values } = parseArgs({ args: rest, options: {
      port: { type: 'string', default: '4317' },
      host: { type: 'string', default: '127.0.0.1' },
      'data-dir': { type: 'string' },
      open: { type: 'boolean', default: false },
    } });
    await serve({
      port: values.port, host: values.host,
      dataDir: values['data-dir'], open: values.open,
    });
  } else {
    process.stderr.write('用法：worktodo serve [--port 4317] [--host 127.0.0.1] [--data-dir <path>]\n');
    process.exitCode = 2;
  }
}
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/server/http-command.test.js tests/server/http-server.test.js`
Expected: PASS。

- [ ] **Step 6: 提交**

```bash
git add server/http/command.js server/app.js server/main.js tests/server/http-command.test.js
git commit -m "新增：HTTP 仓储指令与服务器装配"
```

---

### Task 14: 浏览器 HTTP 仓储适配器

**Files:**
- Create: `src/data/http-repository.js`
- Create: `tests/contract/http.test.js`
- Test: `tests/data/http-repository.test.js`

**Interfaces:**
- Produces: `createHttpRepositories({ baseUrl, fetchImpl, getConfig })` 返回五个仓储对象；可空/void 方法按 `contracts.js` 还原。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHttpRepositories } from '../../src/data/http-repository.js';

test('HTTP 适配器剔除尾部 undefined 并把 null 还原为 undefined', async () => {
  const calls = [];
  const repositories = createHttpRepositories({
    baseUrl: 'http://127.0.0.1:1',
    getConfig: async () => ({ token: 't' }),
    fetchImpl: async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, json: async () => ({ ok: true, result: null }) };
    },
  });
  assert.equal(await repositories.tasks.get('missing'), undefined);
  assert.deepEqual(calls[0].body.args, ['missing']);
  await repositories.tasks.list();
  assert.deepEqual(calls[1].body.args, []);
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/data/http-repository.test.js`
Expected: FAIL。

- [ ] **Step 3: 实现适配器**

```js
import { ConflictError, TransitionError, ValidationError } from '../domain/errors.js';
import { NULLABLE_METHODS, VOID_METHODS } from './contracts.js';

function trimArgs(args) {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) end -= 1;
  return args.slice(0, end);
}

function toBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function encodeBlob(blob) {
  if (!(blob instanceof Blob)) return blob;
  return {
    __worktodoBlob: true,
    mimeType: blob.type,
    base64: toBase64(await blob.arrayBuffer()),
  };
}

function decodeBlob(value) {
  if (value?.__worktodoBlob !== true) return value;
  return new Blob([fromBase64(value.base64)], { type: value.mimeType });
}

function rebuildError(error) {
  const message = error?.message ?? '请求失败';
  if (error?.name === 'ConflictError') return new ConflictError(error.entityId ?? error.taskId ?? '');
  if (error?.name === 'TransitionError') return new TransitionError(message);
  if (error?.name === 'ValidationError') return new ValidationError(message);
  const next = new Error(message);
  next.name = error?.name ?? 'Error';
  return next;
}

export function createHttpRepositories({ baseUrl, fetchImpl = fetch, getConfig }) {
  let configPromise = null;
  const config = () => {
    configPromise ??= getConfig();
    return configPromise;
  };

  async function send(payload, retried = false) {
    const { token } = await config();
    const response = await fetchImpl(`${baseUrl}/api/v1/data`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-WorkTodo-Token': token },
      body: JSON.stringify(payload),
    });
    if (response.status === 401 && !retried) {
      configPromise = null;
      return send(payload, true);
    }
    const body = await response.json();
    if (!body.ok) throw rebuildError(body.error);
    return body.result;
  }

  function method(repo, name, transformArgs = (args) => args, transformResult = (value) => value) {
    return async (...args) => {
      const key = `${repo}.${name}`;
      const transformedArgs = await transformArgs(args);
      const result = await send({ repo, method: name, args: trimArgs(transformedArgs) });
      const normalized = result === null && (NULLABLE_METHODS.has(key) || VOID_METHODS.has(key)) ? undefined : result;
      return transformResult(normalized);
    };
  }

  const resources = {
    create: method('resources', 'create', async ([resource]) => [{ ...resource, blob: await encodeBlob(resource.blob) }], (result) => ({ ...result, blob: decodeBlob(result.blob) })),
    update: method('resources', 'update', async ([resource, revision]) => [{ ...resource, blob: await encodeBlob(resource.blob) }, revision], (result) => ({ ...result, blob: decodeBlob(result.blob) })),
    get: method('resources', 'get', (args) => args, (result) => result === undefined ? undefined : ({ ...result, blob: decodeBlob(result.blob) })),
    list: method('resources', 'list'),
    attachTask: method('resources', 'attachTask'),
    detachTask: method('resources', 'detachTask'),
    listForTask: method('resources', 'listForTask'),
    listTaskIds: method('resources', 'listTaskIds'),
    delete: method('resources', 'delete'),
  };

  const tasks = Object.fromEntries([
    'create', 'findByOccurrenceKey', 'createIfOccurrenceAbsent', 'get', 'update', 'list',
    'listTrashed', 'permanentlyDelete', 'deleteCreated', 'listScheduled', 'listCompleted',
    'listCreated', 'listByLifecycle', 'listByParent', 'listEventsByOccurredAt', 'getMany',
    'search', 'createCategory', 'getCategory', 'listCategories', 'updateCategory',
  ].map((name) => [name, method('tasks', name)]));
  tasks.deleteCategoryAndMoveTasks = method(
    'tasks',
    'deleteCategoryAndMoveTasks',
    ([categoryId, destinationId, options = {}]) => [categoryId, destinationId, { updatedAt: options.updatedAt }],
  );

  const tags = Object.fromEntries(['create', 'get', 'list', 'update'].map((name) => [name, method('tags', name)]));
  tags.deleteAndDetach = method(
    'tags',
    'deleteAndDetach',
    ([id, options = {}]) => [id, { updatedAt: options.updatedAt }],
  );

  return {
    tasks,
    tags,
    templates: Object.fromEntries(['createWithTask', 'get', 'list', 'update'].map((name) => [name, method('templates', name)])),
    resources,
    settings: Object.fromEntries(['getSettings', 'saveSettings', 'getMetadata', 'saveMetadata'].map((name) => [name, method('settings', name)])),
  };
}
```

注意：`deleteCategoryAndMoveTasks` 与 `deleteAndDetach` 的最后一个参数包含函数，适配器必须只发送 `{ updatedAt }`：

```js
deleteCategoryAndMoveTasks: method('tasks', 'deleteCategoryAndMoveTasks',
  ([categoryId, destinationId, options = {}]) => [categoryId, destinationId, { updatedAt: options.updatedAt }]),
deleteAndDetach: method('tags', 'deleteAndDetach', ([id, options = {}]) => [id, { updatedAt: options.updatedAt }]),
```

用这些显式覆盖替代 `Object.fromEntries` 中的同名项。

- [ ] **Step 4: 运行适配器单测**

Run: `node --test tests/data/http-repository.test.js`
Expected: PASS。

- [ ] **Step 5: 用真实服务器跑契约套件**

新建 `tests/contract/http.test.js`。每个用例起独立数据目录与临时端口，用例结束由套件的 `dispose` 关闭服务器并删除目录：

```js
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createServerApp } from '../../server/app.js';
import { createHttpRepositories } from '../../src/data/http-repository.js';
import { registerRepositoryContract } from './repository-suite.js';

async function createHttpTestRepositories() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-http-contract-'));
  const app = await createServerApp({ dataDir });
  try {
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(0, '127.0.0.1', resolve);
    });
  } catch (error) {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
    throw error;
  }
  const port = app.instance.server.address().port;
  const repositories = createHttpRepositories({
    baseUrl: `http://127.0.0.1:${port}`,
    getConfig: async () => ({ token: app.instance.token }),
  });
  repositories.dispose = async () => {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  };
  return repositories;
}

registerRepositoryContract({ label: 'HTTP', createRepositories: createHttpTestRepositories });
```

Run: `node --test tests/contract/http.test.js`
Expected: PASS。契约套件失败时修适配器或服务器，不在套件里放宽断言。

- [ ] **Step 6: 提交**

```bash
git add src/data/http-repository.js tests/data/http-repository.test.js tests/contract/http.test.js
git commit -m "新增：浏览器 HTTP 仓储适配器与契约验证"
```

---

### Task 15: Web 工作台装配与运行时

**Files:**
- Create: `src/web/main.js`
- Modify: `src/dashboard/app.js`（如需导出 `mountDashboard` 之外的配置）
- Test: `tests/e2e-web` 在 Task 16 覆盖

**Interfaces:**
- Produces: Web 入口读取 `/api/v1/config`，构造 HTTP 仓储、服务与 runtime，调用 `mountDashboard`。

- [ ] **Step 1: 创建 web/main.js**

```js
import { createHttpRepositories } from '../data/http-repository.js';
import { TaskService } from '../services/task-service.js';
import { TagService } from '../services/tag-service.js';
import { SubtaskService } from '../services/subtask-service.js';
import { TaskQueryService } from '../services/task-query-service.js';
import { StatisticsService } from '../services/statistics-service.js';
import { SummaryService } from '../services/summary-service.js';
import { RecurringService } from '../services/recurring-service.js';
import { ResourceService } from '../services/resource-service.js';
import { BackupService } from '../services/backup-service.js';
import { generateId } from '../shared/ids.js';
import { mountDashboard } from '../dashboard/app.js';

async function loadConfig() {
  const response = await fetch('/api/v1/config', { cache: 'no-store' });
  if (!response.ok) throw new Error('无法读取服务器配置');
  return response.json();
}

async function main() {
  const config = await loadConfig();
  const repositories = createHttpRepositories({
    baseUrl: location.origin,
    getConfig: loadConfig,
  });
  const taskService = new TaskService(repositories.tasks);
  const subtaskService = new SubtaskService(taskService, repositories.tasks);
  const recurringService = new RecurringService({
    taskService,
    taskRepository: repositories.tasks,
    templateRepository: repositories.templates,
    subtaskService,
    generateId,
  });
  const query = new TaskQueryService(repositories.tasks);
  const statistics = new StatisticsService(repositories.tasks);
  const channel = new BroadcastChannel('worktodo');

  mountDashboard({
    services: {
      taskService,
      subtaskService,
      recurringService,
      query,
      statistics,
      summaryService: new SummaryService({ statistics, query }),
      tagService: new TagService(repositories.tags),
      resourceService: new ResourceService(repositories.resources),
      settingsRepository: repositories.settings,
      backupService: new BackupService(repositories.tasks, {
        settingsRepository: repositories.settings,
        resourceRepository: repositories.resources,
        appVersion: config.version,
      }),
      csvService: null,
    },
    runtime: {
      getVersion: () => config.version,
      notifyTaskChanged: (taskId) => channel.postMessage({ type: 'TASK_CHANGED', taskId }),
      onExternalChange: (handler) => {
        channel.onmessage = (event) => handler(event.data);
        const refresh = () => handler({ type: 'TASK_CHANGED', taskId: null });
        window.addEventListener('focus', refresh);
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') refresh();
        });
      },
      capabilities: {
        referenceFiles: false,
        badges: false,
        resources: false,
        welcome: false,
        views: ['today', 'inbox', 'all', 'completed', 'trash', 'settings'],
        settingsSections: ['categories', 'tags'],
      },
    },
  });
}

main().catch((error) => {
  console.error(error);
  const app = document.querySelector('.app');
  if (app !== null) app.hidden = false;
  const section = document.createElement('section');
  section.className = 'view-section view-section--panel';
  const heading = document.createElement('h2');
  heading.textContent = '工作台没有加载成功';
  const message = document.createElement('p');
  message.textContent = error?.message ?? '请刷新页面重试。';
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.textContent = '重试';
  retry.addEventListener('click', () => location.reload());
  section.append(heading, message, retry);
  document.querySelector('#view-root')?.replaceChildren(section);
});
```

- [ ] **Step 2: 运行语法检查**

Run: `npm run check:syntax`
Expected: PASS。

- [ ] **Step 3: 提交**

```bash
git add src/web/main.js
git commit -m "新增：Web 工作台入口与运行时能力"
```

---

### Task 16: Web E2E 独立环境与核心闭环

**Files:**
- Create: `playwright.web.config.js`
- Create: `tests/e2e-web/fixtures.js`
- Create: `tests/e2e-web/core.spec.js`
- Modify: `package.json`（Task 1 已加脚本）

**Interfaces:**
- Produces: `webApp` fixture，每个用例独立临时数据目录与端口；测试 `#/today` 快速新增与完成、隐藏路由回退、设置页能力裁剪、严格 CSP 空状态、删除分类/标签后的任务归属与事件。

- [ ] **Step 1: 写配置与 fixture**

`playwright.web.config.js`：

```js
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e-web',
  timeout: 45_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
});
```

`tests/e2e-web/fixtures.js`：

```js
import { test as base, expect } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

async function startServer() {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-web-'));
  const child = spawn(process.execPath, ['server/main.js', 'serve', '--port', '0', '--data-dir', dataDir], {
    cwd: path.resolve(import.meta.dirname, '../..'),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const url = await new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => reject(new Error(`server 启动超时：${output}`)), 15_000);
    child.stdout.on('data', (chunk) => {
      output += chunk;
      const match = output.match(/WORKTODO_LISTENING (http:\/\/127\.0\.0\.1:\d+\/)/);
      if (match !== null) { clearTimeout(timer); resolve(match[1]); }
    });
    child.once('exit', (code) => reject(new Error(`server 退出：${code}\n${output}`)));
  });
  return { child, dataDir, url };
}

export const test = base.extend({
  webApp: async ({}, use) => {
    const app = await startServer();
    await use(app);
    app.child.kill('SIGTERM');
    await new Promise((resolve) => app.child.once('exit', resolve));
    await rm(app.dataDir, { recursive: true, force: true });
  },
});

export { expect };
```

- [ ] **Step 2: 写核心用例**

```js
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
  await expect(page.getByText('写周报')).toBeVisible();
  await page.getByRole('checkbox', { name: /^完成任务：/ }).first().click();
  await expect(page.getByText('已完成任务')).toBeVisible();
  expect(errors.filter((text) => text.includes('Content Security Policy'))).toEqual([]);
});

test('隐藏路由回退到今日', async ({ page, webApp }) => {
  await page.goto(`${webApp.url}dashboard/#/week`);
  await expect(page.locator('#page-title')).toHaveText('今日工作');
  await expect(page.locator('[data-route="week"]')).toBeHidden();
  await expect(page.locator('[data-route="today"]')).toBeVisible();
  await expect(page.locator('#view-root')).not.toBeEmpty();
});

test('Web 设置页只渲染分类与标签且无脚本错误', async ({ page, webApp }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto(`${webApp.url}dashboard/#/settings`);
  await expect(page.getByRole('heading', { name: '分类' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '标签' })).toBeVisible();
  await expect(page.locator('#data-management')).toHaveCount(0);
  await expect(page.locator('#clear-all-data')).toHaveCount(0);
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
  await page.locator('[data-category-id="c-web"] [data-category-action="delete"]').click();
  await page.locator('#delete-category-dialog button[value="confirm"]').click();
  await expect(page.locator('[data-category-id="c-web"]')).toHaveCount(0);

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
```

- [ ] **Step 3: 运行**

Run: `npm run test:e2e:web`
Expected: PASS。若任务行按钮名称与现有 UI 不一致，按 `tests/e2e/task-lifecycle.spec.js` 的选择器调整测试，不改产品行为。

- [ ] **Step 4: 提交**

```bash
git add playwright.web.config.js tests/e2e-web/fixtures.js tests/e2e-web/core.spec.js
git commit -m "测试：新增 Web 工作台独立 E2E 环境"
```

### Task 17: CLI 基础（参数、输出、上下文、退出码）

**Files:**
- Create: `cli/args.js`
- Create: `cli/output.js`
- Create: `cli/context.js`
- Create: `cli/main.js`
- Create: `cli/commands/index.js`（占位分发，Task 18 替换）
- Test: `tests/cli/cli-foundation.test.js`

**Interfaces:**
- Produces: `parseArgv(argv)`、`printResult(result, json)`、`createCliContext({ dataDir })`、`runCli(argv, io)` 返回退出码。
- `runCli` 是测试入口；`cli/main.js` 只设置 `process.exitCode`。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { parseArgv } from '../../cli/args.js';
import { runCli, exitCodeFor } from '../../cli/main.js';

test('解析命令、位置参数与布尔/值选项', () => {
  const parsed = parseArgv(['add', '写周报', '--date', 'today', '--json']);
  assert.equal(parsed.command, 'add');
  assert.deepEqual(parsed.positionals, ['写周报']);
  assert.equal(parsed.options.date, 'today');
  assert.equal(parsed.options.json, true);
});

test('未知选项抛用法错误', () => {
  assert.throws(() => parseArgv(['list', '--nope']), /未知选项/);
});

test('全局 --help 与 -h 都输出用法且不打开数据库', async () => {
  for (const argv of [['--help'], ['-h']]) {
    const stdout = [];
    const code = await runCli(argv, {
      stdout: { write: (text) => stdout.push(text) },
      stderr: { write: () => {} },
    });
    assert.equal(code, 0);
    assert.match(stdout.join(''), /用法：worktodo/);
  }
});

test('BusyError 映射为退出码 5', () => {
  const error = new Error('数据库正忙，请稍后重试');
  error.name = 'BusyError';
  assert.equal(exitCodeFor(error), 5);
});
```

`runCli` 与 `exitCodeFor` 都从 `../../cli/main.js` 导入。

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/cli/cli-foundation.test.js`
Expected: FAIL。

- [ ] **Step 3: 写 args.js**

```js
const VALUE_OPTIONS = new Set(['date', 'time', 'due-time', 'data-dir', 'expect-revision', 'port', 'host']);
const BOOLEAN_OPTIONS = new Set(['json', 'force', 'merge', 'replace', 'help', 'version', 'open']);
const ALIASES = new Map([['h', 'help'], ['v', 'version']]);

export class UsageError extends Error {
  constructor(message) { super(message); this.name = 'UsageError'; }
}

export function parseArgv(argv) {
  const [command = 'help', ...rest] = argv;
  const positionals = [];
  const options = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) {
      if (token.startsWith('-') && token.length === 2) {
        const name = ALIASES.get(token.slice(1));
        if (name === undefined) throw new UsageError(`未知选项：${token}`);
        options[name] = true;
        continue;
      }
      positionals.push(token);
      continue;
    }
    const [rawName, inlineValue] = token.slice(2).split('=', 2);
    const name = ALIASES.get(rawName) ?? rawName;
    if (BOOLEAN_OPTIONS.has(name)) {
      options[name] = inlineValue === undefined ? true : inlineValue !== 'false';
      continue;
    }
    if (!VALUE_OPTIONS.has(name)) throw new UsageError(`未知选项：--${name}`);
    const value = inlineValue ?? rest[++index];
    if (value === undefined) throw new UsageError(`选项 --${name} 需要值`);
    options[name] = value;
  }
  return { command, positionals, options };
}
```

- [ ] **Step 4: 写 output.js 与 context.js**

`cli/output.js`：

```js
export function printResult(result, json, io = process) {
  if (json) {
    io.stdout.write(`${JSON.stringify(result)}\n`);
    return;
  }
  if (typeof result === 'string') {
    io.stdout.write(`${result}\n`);
    return;
  }
  io.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export function printError(error, json, io = process) {
  const message = error?.message ?? '命令没有完成';
  if (json) io.stderr.write(`${JSON.stringify({ ok: false, error: { name: error?.name, message } })}\n`);
  else io.stderr.write(`${message}\n`);
}
```

`cli/context.js`：

```js
import { mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { openDatabase, withTransaction } from '../server/storage/sqlite/connection.js';
import { createSqliteRepositories } from '../server/storage/sqlite/index.js';
import { TaskService } from '../src/services/task-service.js';
import { SubtaskService } from '../src/services/subtask-service.js';
import { RecurringService } from '../src/services/recurring-service.js';
import { TaskQueryService } from '../src/services/task-query-service.js';
import { TagService } from '../src/services/tag-service.js';
import { BackupService } from '../src/services/backup-service.js';
import { generateId } from '../src/shared/ids.js';

export function defaultDataDir() {
  if (process.platform === 'win32') return path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'WorkTodo');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'WorkTodo');
  return path.join(process.env.XDG_DATA_HOME ?? path.join(os.homedir(), '.local', 'share'), 'worktodo');
}

export async function createCliContext({ dataDir = process.env.WORKTODO_DATA_DIR ?? defaultDataDir(), migrate = true } = {}) {
  mkdirSync(dataDir, { recursive: true });
  const connection = await openDatabase({ dataDir, migrate });
  const repositories = createSqliteRepositories({ connection });
  const taskService = new TaskService(repositories.tasks);
  const subtaskService = new SubtaskService(taskService, repositories.tasks);
  const recurringService = new RecurringService({
    taskService,
    taskRepository: repositories.tasks,
    templateRepository: repositories.templates,
    subtaskService,
    generateId,
  });
  return {
    dataDir,
    connection,
    repositories,
    taskService,
    subtaskService,
    recurringService,
    query: new TaskQueryService(repositories.tasks),
    tagService: new TagService(repositories.tags),
    backupService: new BackupService(repositories.tasks, {
      settingsRepository: repositories.settings,
      resourceRepository: repositories.resources,
      appVersion: '1.10.0',
    }),
    withTransaction: (fn, mode) => withTransaction(connection, fn, mode),
    close: () => connection.db.close(),
  };
}
```

- [ ] **Step 5: 写 main.js 与退出码**

```js
#!/usr/bin/env node
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { parseArgv, UsageError } from './args.js';
import { createCliContext } from './context.js';
import { printError, printResult } from './output.js';
import { runCommand } from './commands/index.js';

const EXIT = { usage: 2, validation: 3, conflict: 4, internal: 5 };
const USAGE = '用法：worktodo <add|list|done|start|postpone|trash|show|import|export|serve|doctor> [选项]\n';

export function exitCodeFor(error) {
  if (error?.name === 'UsageError') return EXIT.usage;
  if (error?.name === 'ConflictError') return EXIT.conflict;
  if (['ValidationError', 'TransitionError', 'ConstraintError'].includes(error?.name)) return EXIT.validation;
  // 数据库忙、schema 过新、服务器正在运行都属于内部/环境错误（spec §10.2）。
  if (['BusyError', 'ServerRunningError'].includes(error?.name)) return EXIT.internal;
  return EXIT.internal;
}

export async function runCli(argv, io = process) {
  if (argv.includes('--version') || argv.includes('-v')) {
    const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
    io.stdout.write(`${packageJson.version}\n`);
    return 0;
  }
  // 全局帮助必须先于 parseArgv：否则 `worktodo --help` 会把 `--help` 当成命令名，
  // 进而打开数据库并报“命令尚未实现”。
  if (argv.includes('--help') || argv.includes('-h')) {
    io.stdout.write(USAGE);
    return 0;
  }
  let parsed;
  try {
    parsed = parseArgv(argv);
  } catch (error) {
    printError(error, false, io);
    return EXIT.usage;
  }
  if (parsed.options.help || parsed.command === 'help') {
    io.stdout.write(USAGE);
    return 0;
  }
  let context;
  try {
    context = parsed.command === 'serve' ? undefined : await createCliContext({
      dataDir: parsed.options['data-dir'],
      migrate: parsed.command !== 'doctor',
    });
    const result = await runCommand(parsed, context, io);
    printResult(result, parsed.options.json === true, io);
    return 0;
  } catch (error) {
    printError(error, parsed.options.json === true, io);
    return exitCodeFor(error);
  } finally {
    context?.close?.();
  }
}

if (process.argv[1] !== undefined
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = await runCli(process.argv.slice(2));
}
```

`cli/commands/index.js` 占位：

```js
import { UsageError } from '../args.js';

export async function runCommand(parsed) {
  throw new UsageError(`命令尚未实现：${parsed.command}`);
}
```

- [ ] **Step 6: 运行测试**

Run: `node --test tests/cli/cli-foundation.test.js`
Expected: PASS。

- [ ] **Step 7: 提交**

```bash
git add cli/args.js cli/output.js cli/context.js cli/main.js cli/commands/index.js tests/cli/cli-foundation.test.js
git commit -m "新增：CLI 参数、输出与数据库上下文"
```

---

### Task 18: CLI 核心任务命令

**Files:**
- Create: `cli/commands/index.js`
- Create: `cli/commands/add.js`
- Create: `cli/commands/list.js`
- Create: `cli/commands/show.js`
- Create: `cli/commands/done.js`
- Create: `cli/commands/start.js`
- Create: `cli/commands/postpone.js`
- Create: `cli/commands/trash.js`
- Create: `cli/commands/resolve-task.js`
- Test: `tests/cli/cli-task-commands.test.js`
- Test: `tests/cli/cli-concurrency.test.js`

**Interfaces:**
- Produces: `runCommand(parsed, context, io)`；任务 ID 前缀解析；`done` 使用 `recurringService.complete`。
- Consumes: `context.taskService`、`context.recurringService`、`context.query`。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createCliContext } from '../../cli/context.js';
import { runCli } from '../../cli/main.js';
import { createServerApp } from '../../server/app.js';
import { createHttpRepositories } from '../../src/data/http-repository.js';
import { createTask } from '../../src/domain/task.js';

function capture() {
  const out = { stdout: '', stderr: '' };
  return { out, io: { stdout: { write: (value) => { out.stdout += value; } }, stderr: { write: (value) => { out.stderr += value; } } } };
}

test('add/list/done 操作同一 SQLite 数据', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  try {
    const { out, io } = capture();
    assert.equal(await runCli(['add', '写周报', '--date', 'today', '--json', '--data-dir', dataDir], io), 0);
    const created = JSON.parse(out.stdout);
    assert.equal(created.task.title, '写周报');

    out.stdout = '';
    assert.equal(await runCli(['list', 'today', '--json', '--data-dir', dataDir], io), 0);
    assert.equal(JSON.parse(out.stdout).length, 1);

    out.stdout = '';
    assert.equal(await runCli(['done', created.task.id.slice(0, 8), '--json', '--data-dir', dataDir], io), 0);
    assert.equal(JSON.parse(out.stdout).task.lifecycle, 'completed');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('CLI 与 Web/HTTP 读写同一数据目录', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-web-'));
  const app = await createServerApp({ dataDir });
  try {
    await new Promise((resolve, reject) => {
      app.instance.server.once('error', reject);
      app.instance.server.listen(0, '127.0.0.1', resolve);
    });
    const port = app.instance.server.address().port;
    const http = createHttpRepositories({
      baseUrl: `http://127.0.0.1:${port}`,
      getConfig: async () => ({ token: app.instance.token }),
    });

    const { out, io } = capture();
    assert.equal(await runCli(['add', 'CLI 任务', '--date', 'inbox', '--json', '--data-dir', dataDir], io), 0);
    const created = JSON.parse(out.stdout).task;
    assert.equal((await http.tasks.get(created.id)).title, 'CLI 任务');

    const webTask = createTask({ title: '网页任务' }, '2026-12-03T08:00:00.000Z', 'web-task-1');
    await http.tasks.create(webTask, {
      id: 'web-event-1', taskId: webTask.id, type: 'CREATE', occurredAt: '2026-12-03T08:00:00.000Z', detail: null,
    });

    out.stdout = '';
    assert.equal(await runCli(['list', 'inbox', '--json', '--data-dir', dataDir], io), 0);
    assert.deepEqual(JSON.parse(out.stdout).map((task) => task.title).sort(), ['CLI 任务', '网页任务']);
  } finally {
    await app.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('done 完成重复任务时生成下一实例', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  const context = await createCliContext({ dataDir });
  try {
    const { task } = await context.recurringService.createTemplate({
      title: '每日站会',
      scheduledDate: '2026-12-03',
      recurrence: { frequency: 'daily', interval: 1 },
    });
    const { out, io } = capture();
    assert.equal(await runCli(['done', task.id, '--json', '--data-dir', dataDir], io), 0);
    const result = JSON.parse(out.stdout);
    assert.equal(result.task.lifecycle, 'completed');
    assert.equal(result.nextTaskCreated, true);
    assert.equal(result.nextTask.scheduledDate, '2026-12-04');
    assert.equal((await context.repositories.tasks.list()).length, 2);
  } finally {
    context.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('done 对含未完成子任务的父任务：默认拒绝，--force 级联完成', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  const context = await createCliContext({ dataDir });
  try {
    const { task: parent } = await context.taskService.create({
      title: '上线', scheduledDate: '2026-12-03',
    });
    await context.subtaskService.createSubtask(parent.id, { title: '回归' });
    const { out, io } = capture();
    assert.equal(await runCli(['done', parent.id, '--json', '--data-dir', dataDir], io), 3);
    assert.match(out.stderr, /未完成子任务/);

    out.stdout = '';
    out.stderr = '';
    assert.equal(await runCli(['done', parent.id, '--json', '--force', '--data-dir', dataDir], io), 0);
    const result = JSON.parse(out.stdout);
    assert.equal(result.task.lifecycle, 'completed');
    assert.equal(result.completedChildren.length, 1);
    const stored = await context.repositories.tasks.list({ parentId: parent.id });
    assert.equal(stored[0].lifecycle, 'completed');
  } finally {
    context.close();
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

> 说明：用 `createCliContext` 预置重复模板/子任务，再用 `runCli --data-dir` 执行命令。两个连接同进程、都不持有长事务，WAL 下可同时打开；`runCli` 结束会关闭自己的连接。

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/cli/cli-task-commands.test.js`
Expected: FAIL。

- [ ] **Step 3: 写 ID 解析与命令分发**

`cli/commands/resolve-task.js`：

```js
import { UsageError } from '../args.js';

export async function resolveTask(context, prefix) {
  if (typeof prefix !== 'string' || prefix.length < 4) throw new UsageError('任务 ID 至少需要 4 位');
  const tasks = await context.repositories.tasks.list();
  const matches = tasks.filter((task) => task.id.startsWith(prefix));
  if (matches.length === 0) throw new UsageError(`找不到任务 ${prefix}`);
  if (matches.length > 1) throw new UsageError(`任务前缀 ${prefix} 不唯一：${matches.map((task) => task.id.slice(0, 8)).join(', ')}`);
  return matches[0];
}

export function expectedRevision(parsed, task) {
  const value = parsed.options['expect-revision'];
  return value === undefined ? task.revision : Number(value);
}
```

`expectedRevision(parsed, task)` 供 Step 4 的 `done` / `start` / `postpone` / `trash` 使用：未传 `--expect-revision` 时取当前 revision，传入时以用户值为准。

`cli/commands/index.js`：

```js
import { addCommand } from './add.js';
import { listCommand } from './list.js';
import { showCommand } from './show.js';
import { doneCommand } from './done.js';
import { startCommand } from './start.js';
import { postponeCommand } from './postpone.js';
import { trashCommand } from './trash.js';
import { UsageError } from '../args.js';

const COMMANDS = {
  add: addCommand, list: listCommand, show: showCommand, done: doneCommand,
  start: startCommand, postpone: postponeCommand, trash: trashCommand,
};

export async function runCommand(parsed, context, io) {
  const command = COMMANDS[parsed.command];
  if (command === undefined) throw new UsageError(`未知命令：${parsed.command}`);
  return command(parsed, context, io);
}
```

- [ ] **Step 4: 写各命令**

`add.js`：

```js
import { UsageError } from '../args.js';
import { addLocalDays, toLocalDate } from '../../src/domain/dates.js';

export async function addCommand(parsed, context) {
  const [title] = parsed.positionals;
  if (title === undefined) throw new UsageError('add 需要任务标题');
  const today = toLocalDate(new Date());
  const date = parsed.options.date ?? 'today';
  const scheduledDate = date === 'inbox' ? null
    : date === 'today' ? today
    : date === 'tomorrow' ? addLocalDays(today, 1)
    : date;
  return context.taskService.create({
    title,
    scheduledDate,
    startTime: parsed.options.time ?? null,
    dueTime: parsed.options['due-time'] ?? null,
  });
}
```

`list.js`：

```js
import { UsageError } from '../args.js';
import { toLocalDate } from '../../src/domain/dates.js';

export async function listCommand(parsed, context) {
  const scope = parsed.positionals[0] ?? 'today';
  const today = toLocalDate(new Date());
  const tasks = scope === 'today' ? await context.query.today(today)
    : scope === 'inbox' ? await context.query.inbox()
    : scope === 'week' ? (await context.query.week(today)).tasks
    : scope === 'completed' ? await context.query.completed()
    : scope === 'trash' ? await context.query.trashed()
    : scope === 'all' ? await context.query.search({})
    : (() => { throw new UsageError(`未知列表：${scope}`); })();
  return tasks.map((task) => ({ id: task.id.slice(0, 8), title: task.title, lifecycle: task.lifecycle, scheduledDate: task.scheduledDate }));
}
```

`show.js`：

```js
import { resolveTask } from './resolve-task.js';

export async function showCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return { task };
}
```

`done.js`：

```js
import { expectedRevision, resolveTask } from './resolve-task.js';

export async function doneCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.recurringService.complete(task.id, expectedRevision(parsed, task), { force: parsed.options.force === true });
}
```

`start.js`：

```js
import { expectedRevision, resolveTask } from './resolve-task.js';
export async function startCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.taskService.start(task.id, expectedRevision(parsed, task));
}
```

`postpone.js`：

```js
import { UsageError } from '../args.js';
import { expectedRevision, resolveTask } from './resolve-task.js';
export async function postponeCommand(parsed, context) {
  const [prefix, date] = parsed.positionals;
  if (date === undefined) throw new UsageError('postpone 需要任务 ID 与日期');
  const task = await resolveTask(context, prefix);
  return context.taskService.postpone(task.id, date, expectedRevision(parsed, task));
}
```

`trash.js`：

```js
import { expectedRevision, resolveTask } from './resolve-task.js';
export async function trashCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.taskService.trash(task.id, expectedRevision(parsed, task));
}
```

- [ ] **Step 5: 运行测试**

Run: `node --test tests/cli/cli-task-commands.test.js`
Expected: PASS。若 `done` 返回结构包含 `task`，测试成立；`RecurringService.complete` 返回 `{ task, event, ... }`。

- [ ] **Step 6: 增加两进程并发冲突测试**

`tests/cli/cli-concurrency.test.js`：

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const repoRoot = path.resolve(import.meta.dirname, '../..');

function run(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['cli/main.js', ...args], { cwd: repoRoot });
    let stdout = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.on('exit', (code) => resolve({ code, stdout }));
  });
}

test('两个 CLI 同时完成同一任务时一方冲突且数据完好', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-race-'));
  try {
    const created = await run(['add', '并发任务', '--date', 'today', '--json', '--data-dir', dataDir]);
    const id = JSON.parse(created.stdout).task.id;
    const args = ['done', id.slice(0, 8), '--expect-revision', '0', '--json', '--data-dir', dataDir];
    const [left, right] = await Promise.all([run(args), run(args)]);
    assert.deepEqual([left.code, right.code].sort(), [0, 4]);
    const shown = await run(['show', id.slice(0, 8), '--json', '--data-dir', dataDir]);
    assert.equal(JSON.parse(shown.stdout).task.lifecycle, 'completed');
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 7: 运行并发测试**

Run: `node --test tests/cli/cli-concurrency.test.js`
Expected: PASS；退出码为 `[0, 4]`，最终任务为 `completed`。

- [ ] **Step 8: 提交**

```bash
git add cli/commands tests/cli/cli-task-commands.test.js
git commit -m "新增：CLI 核心任务命令"
```

---

### Task 19: CLI 导入、导出与诊断

**Files:**
- Create: `cli/commands/import.js`
- Create: `cli/commands/export.js`
- Create: `cli/commands/doctor.js`
- Create: `cli/commands/serve.js`
- Modify: `cli/commands/index.js`
- Test: `tests/cli/cli-backup-doctor.test.js`

**Interfaces:**
- Produces: `import` 拒绝服务器运行时执行；`export` 输出扩展兼容 JSON；`doctor` 输出 schema、锁与 `integrity_check`。

- [ ] **Step 1: 写失败测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { runCli } from '../../cli/main.js';
import { createCliContext } from '../../cli/context.js';

const NOW = '2026-12-03T08:00:00.000Z';
const CATEGORY_ID = '11111111-1111-4111-8111-111111111111';
const TAG_ID = '22222222-2222-4222-8222-222222222222';
const TASK_1 = '33333333-3333-4333-8333-333333333333';
const TASK_2 = '44444444-4444-4444-8444-444444444444';
const TEMPLATE_ID = '55555555-5555-4555-8555-555555555555';

function capture() {
  const out = { stdout: '', stderr: '' };
  return { out, io: { stdout: { write: (v) => { out.stdout += v; } }, stderr: { write: (v) => { out.stderr += v; } } } };
}

function task(id, title) {
  return {
    id, title, description: '', priority: 'none', categoryId: null, parentId: null,
    tagIds: [], seriesId: null, occurrenceKey: null,
    scheduledDate: '2026-12-03', firstScheduledDate: '2026-12-03',
    startTime: null, dueTime: null, lifecycle: 'todo', revision: 0,
    createdAt: NOW, updatedAt: NOW, completedAt: null, trashedAt: null,
  };
}

test('import 扩展备份后数量一致，旧版 v2 模板可导入并可导出', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  try {
    const backup = JSON.stringify({
      schemaVersion: 2, appVersion: '1.10.0', exportedAt: NOW,
      tasks: [task(TASK_1, '写周报'), task(TASK_2, '客户回访')],
      categories: [{ id: CATEGORY_ID, name: '销售', createdAt: NOW, updatedAt: NOW }],
      events: [
        { id: '66666666-6666-4666-8666-666666666666', taskId: TASK_1, type: 'CREATE', occurredAt: NOW, detail: null },
        { id: '77777777-7777-4777-8777-777777777777', taskId: TASK_2, type: 'CREATE', occurredAt: NOW, detail: null },
      ],
      tags: [{ id: TAG_ID, name: '客户', createdAt: NOW, updatedAt: NOW }],
      // 旧版 v2 模板只有这四个字段，没有 scheduledDate/recurrence。
      recurringTemplates: [{ id: TEMPLATE_ID, title: '旧模板', active: true, updatedAt: NOW }],
      resources: [], taskResources: [], resourceCopyWarnings: 0, settings: {},
    });
    const file = path.join(dataDir, 'backup.json');
    await writeFile(file, backup);
    const { out, io } = capture();
    assert.equal(await runCli(['import', file, '--replace', '--json', '--data-dir', dataDir], io), 0);
    const imported = JSON.parse(out.stdout);
    assert.equal(imported.taskCount, 2);
    assert.equal(imported.categoryCount, 1);
    assert.equal(imported.eventCount, 2);

    out.stdout = '';
    const exportedFile = path.join(dataDir, 'exported.json');
    assert.equal(await runCli(['export', exportedFile, '--json', '--data-dir', dataDir], io), 0);
    const exported = JSON.parse(await readFile(exportedFile, 'utf8'));
    assert.equal(exported.tasks.length, 2);
    assert.equal(exported.categories.length, 1);
    assert.equal(exported.tags.length, 1);
    assert.equal(exported.events.length, 2);
    assert.equal(exported.recurringTemplates.length, 1);
    assert.deepEqual(exported.recurringTemplates[0], {
      id: TEMPLATE_ID, title: '旧模板', active: true, updatedAt: NOW,
    });

    out.stdout = '';
    assert.equal(await runCli(['doctor', '--json', '--data-dir', dataDir], io), 0);
    assert.equal(JSON.parse(out.stdout).schemaVersion, 1);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});

test('服务器运行时拒绝导入', async () => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'worktodo-cli-'));
  try {
    // 先把 schema 迁移到当前版本，否则 runCli 会在 openDatabase 阶段就因 server.lock
    // 拒绝迁移，测不到 import.js 自己的检查分支。
    const context = await createCliContext({ dataDir });
    context.close();
    const file = path.join(dataDir, 'backup.json');
    await writeFile(file, '{}');
    await writeFile(path.join(dataDir, 'server.lock'), JSON.stringify({
      pid: process.pid, createdAt: '2026-12-03T08:00:00.000Z',
    }));
    const { out, io } = capture();
    assert.equal(await runCli(['import', file, '--json', '--data-dir', dataDir], io), 5);
    assert.match(out.stderr, /服务器正在运行/);
  } finally {
    await rm(dataDir, { recursive: true, force: true });
  }
});
```

- [ ] **Step 2: 运行确认失败**

Run: `node --test tests/cli/cli-backup-doctor.test.js`
Expected: FAIL。

- [ ] **Step 3: 写 import.js**

```js
import { readFile } from 'node:fs/promises';
import { isServerRunning } from '../../server/storage/sqlite/lock.js';
import { UsageError } from '../args.js';

export async function importCommand(parsed, context) {
  const file = parsed.positionals[0];
  if (file === undefined) throw new UsageError('import 需要备份文件路径');
  if (isServerRunning(context.dataDir)) {
    const error = new Error('服务器正在运行，请先停止服务器再导入');
    error.name = 'ServerRunningError';
    throw error;
  }
  const text = await readFile(file, 'utf8');
  const mode = parsed.options.replace === true ? 'replace' : 'merge';
  return context.withTransaction(() => context.backupService.importBackup(text, mode));
}
```

`cli/context.js` 需要把 `backupService` 同时放进 `services`，或在命令里直接用 `context.backupService`；上面的兼容写法即可。

- [ ] **Step 4: 写 export.js**

```js
import { writeFile } from 'node:fs/promises';
import { UsageError } from '../args.js';

export async function exportCommand(parsed, context) {
  const file = parsed.positionals[0];
  if (file === undefined) throw new UsageError('export 需要输出文件路径');
  const snapshot = await context.withTransaction(() => context.backupService.createBackup(), 'DEFERRED');
  await writeFile(file, context.backupService.serializeBackup(snapshot), 'utf8');
  return { file, taskCount: snapshot.tasks.length };
}
```

- [ ] **Step 5: 写 doctor.js**

```js
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { isServerRunning } from '../../server/storage/sqlite/lock.js';
import { SERVER_SCHEMA_VERSION } from '../../server/storage/sqlite/schema.js';

export async function doctorCommand(parsed, context) {
  const version = context.connection.db.prepare('PRAGMA user_version').get().user_version;
  const integrity = context.connection.db.prepare('PRAGMA integrity_check').get().integrity_check;
  let migrationLock = false;
  try {
    const owner = JSON.parse(readFileSync(path.join(context.dataDir, 'migration.lock'), 'utf8'));
    migrationLock = Number.isInteger(owner.pid);
  } catch {}
  return {
    schemaVersion: version,
    expectedSchemaVersion: SERVER_SCHEMA_VERSION,
    integrity,
    serverRunning: isServerRunning(context.dataDir),
    migrationLock,
    dataDir: context.dataDir,
  };
}
```

- [ ] **Step 6: 注册命令与 serve**

`cli/commands/serve.js`：

```js
import { serve } from '../../server/main.js';

export async function serveCommand(parsed) {
  return serve({
    port: parsed.options.port ?? '4317',
    host: parsed.options.host ?? '127.0.0.1',
    dataDir: parsed.options['data-dir'],
    open: parsed.options.open === true,
  });
}
```

`cli/commands/index.js` 的 `COMMANDS` 增加 `import: importCommand, export: exportCommand, doctor: doctorCommand, serve: serveCommand`。`runCli` 对 `serve` 不创建 CLI context（见 Task 17），避免与服务器争用 `server.lock` 和数据库连接。

- [ ] **Step 7: 运行测试**

Run: `node --test tests/cli/cli-backup-doctor.test.js`
Expected: PASS。

- [ ] **Step 8: 提交**

```bash
git add cli/commands/import.js cli/commands/export.js cli/commands/doctor.js cli/commands/serve.js cli/commands/index.js tests/cli/cli-backup-doctor.test.js
git commit -m "新增：CLI 导入导出与诊断"
```

---

### Task 20: 服务器打包、文档与 ADR

**Files:**
- Create: `scripts/zip.mjs`
- Modify: `scripts/package.mjs`
- Create: `scripts/package-server.mjs`
- Create: `scripts/verify-server-package.mjs`
- Modify: `AGENTS.md`
- Modify: `README.md`
- Modify: `CONTEXT.md`
- Create: `docs/adr/0002-multi-runtime-architecture.md`
- Test: `npm run package:server`、`npm run verify:package:server`

**Interfaces:**
- Produces: `dist/WorkTodo-Server-v<version>.zip`，allowlist 为 `server/`、`cli/`、`mcp/`、`src/`、`package.json`、`LICENSE`、`README.md`。

- [ ] **Step 1: 抽出共享 ZIP 构建器**

把 `scripts/package.mjs` 中的 `crc32`、`createLocalHeader`、`createCentralHeader`、`createEndOfCentralDirectory` 原样移入 `scripts/zip.mjs`，并把 `verify-package.mjs` 的 `findEndOfCentralDirectory`、`readZipEntries` 也抽到该模块导出：

```js
export async function collectFiles(repoRoot, relativeDirectory) { /* 原 collectFiles，改为显式 repoRoot 参数 */ }

export async function buildZip({ repoRoot, entries, outputPath }) {
  // entries: [{ name, data: Buffer }]；返回写入的字节数。
  // 使用原 main() 中的压缩、CRC、local/central header 与 EOCD 逻辑。
  // 写入前 mkdir(path.dirname(outputPath), { recursive: true })。
}
```

`scripts/package.mjs` 改为：

```js
import { buildZip, collectFiles } from './zip.mjs';
const files = ['manifest.json', ...await collectFiles(repoRoot, 'src')];
const entries = await Promise.all(files.map(async (name) => ({
  name, data: await readFile(path.join(repoRoot, name)),
})));
const bytes = await buildZip({ repoRoot, entries, outputPath: archivePath });
console.log(`Created extension package: ${archivePath} (${bytes.toLocaleString('en-US')} bytes)`);
```

`scripts/verify-package.mjs` 同时改为 `import { readZipEntries } from './zip.mjs';`，删除本地重复实现。

- [ ] **Step 2: 写服务器包脚本**

`scripts/package-server.mjs`：

```js
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildZip, collectFiles } from './zip.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const entries = [];
for (const root of ['server', 'cli', 'mcp', 'src']) {
  try {
    for (const name of await collectFiles(repoRoot, root)) {
      entries.push({ name, data: await readFile(path.join(repoRoot, name)) });
    }
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
for (const name of ['LICENSE', 'README.md']) {
  entries.push({ name, data: await readFile(path.join(repoRoot, name)) });
}
entries.push({
  name: 'package.json',
  data: Buffer.from(JSON.stringify({
    name: 'worktodo-server',
    version: manifest.version,
    private: true,
    type: 'module',
    engines: { node: '>=24' },
    bin: { worktodo: 'cli/main.js' },
  }, null, 2)),
});
const outputPath = path.join(repoRoot, 'dist', `WorkTodo-Server-v${manifest.version}.zip`);
const bytes = await buildZip({ repoRoot, entries, outputPath });
console.log(`Created server package: ${outputPath} (${bytes.toLocaleString('en-US')} bytes)`);
```

- [ ] **Step 3: 写服务器包校验脚本**

`scripts/verify-server-package.mjs` 复用 `scripts/zip.mjs` 导出的 `readZipEntries`（从 `verify-package.mjs` 抽到共享模块）：

```js
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { readZipEntries } from './zip.mjs';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const manifest = JSON.parse(await readFile(path.join(repoRoot, 'manifest.json'), 'utf8'));
const archivePath = path.join(repoRoot, 'dist', `WorkTodo-Server-v${manifest.version}.zip`);
const entries = readZipEntries(await readFile(archivePath));
const names = new Set(entries.map(({ name }) => name));

for (const required of ['package.json', 'cli/main.js', 'server/main.js', 'src/dashboard/index.html']) {
  if (!names.has(required)) throw new Error(`服务器包缺少 ${required}`);
}
const forbidden = [...names].filter((name) => /^(tests|dist|node_modules)\//.test(name) || /\.spec\.js$/.test(name));
if (forbidden.length > 0) throw new Error(`服务器包包含禁止条目：${forbidden.join(', ')}`);
const outside = [...names].filter((name) => !/^(server|cli|mcp|src)\//.test(name)
  && !['package.json', 'LICENSE', 'README.md'].includes(name));
if (outside.length > 0) throw new Error(`服务器包包含 allowlist 之外的条目：${outside.join(', ')}`);

const byName = new Map(entries.map((entry) => [entry.name, entry.data.toString('utf8')]));
const packaged = JSON.parse(byName.get('package.json'));
if (packaged.version !== manifest.version) {
  throw new Error(`package.json 版本 ${packaged.version} 与 manifest ${manifest.version} 不一致`);
}
if (packaged.bin?.worktodo !== 'cli/main.js') throw new Error('package.json bin.worktodo 必须指向 cli/main.js');
if (packaged.engines?.node !== '>=24') throw new Error('package.json engines.node 必须是 >=24');
if (!byName.get('cli/main.js').startsWith('#!/usr/bin/env node')) {
  throw new Error('cli/main.js 缺少 node shebang');
}
console.log(`Server package verified: WorkTodo-Server-v${manifest.version}.zip (${entries.length} files)`);
```

- [ ] **Step 4: 更新文档**

`AGENTS.md` 增加：

```markdown
## 多运行时（P1）

- 扩展运行时不依赖 Node、npm 或网络；服务器/CLI/MCP 要求 Node 24+，运行时零第三方依赖。
- 服务器数据目录：Windows `%LOCALAPPDATA%\WorkTodo`，Linux/UOS `${XDG_DATA_HOME:-~/.local/share}/worktodo`。
- HTTP 只监听回环地址；导入前必须停止服务器；目录备份导入要求 `--replace`。
- 新增/修改服务端代码后，先运行 `npm test`，再运行 `npm run package:server` 与 `npm run verify:package:server`。
```

`README.md` 增加“本地 Web 与 CLI”章节，包含：

```markdown
npm run serve
npm run cli -- add "写周报" --date today
npm run cli -- list today
```

并注明：Node 24 与 `node:sqlite` 在 UOS/ARM64 目标环境验证通过前，服务器包只作为开发预览，不列为可用发布物。

`CONTEXT.md` 增加“多运行时边界”一段：扩展 IndexedDB 与服务器 SQLite 独立，只有备份 JSON 是共享契约。

`docs/adr/0002-multi-runtime-architecture.md` 记录 D1-D30 中与运行时、存储、HTTP、发布相关的决策。

- [ ] **Step 5: 运行打包与校验**

Run: `npm run package:server && npm run verify:package:server && npm run package && npm run verify:package`
Expected: PASS，两个包版本一致。服务器包在 UOS/ARM64 验证前只作为开发预览，不作为可用发布物。

- [ ] **Step 6: 提交**

```bash
git add scripts/zip.mjs scripts/package.mjs scripts/package-server.mjs scripts/verify-server-package.mjs AGENTS.md README.md CONTEXT.md docs/adr/0002-multi-runtime-architecture.md
git commit -m "构建：新增服务器包与多运行时文档"
```

---

### Task 21: 全量验证、修复与合并主分支

**Files:**
- 无新增文件；根据失败修复对应模块。

**Interfaces:**
- 产出：`npm test` 全绿、`npm run check:quality` 通过、两个包校验通过、功能分支合并到 `main`。

- [ ] **Step 1: 确认工作区与分支**

Run: `git status --short && git branch --show-current && git worktree list`
Expected: 工作区干净。若当前分支不是 `main` 也不是 `feature/multi-runtime-p1`，从当前提交创建功能分支：

```bash
git switch -c feature/multi-runtime-p1
```

若已存在该分支，执行 `git switch feature/multi-runtime-p1`；不要在其他工作树已检出的分支上直接开发。

- [ ] **Step 2: 运行全量测试**

Run: `npm test`
Expected: 单元、扩展共享 E2E、扩展冲突 E2E、Web E2E 全部通过。

- [ ] **Step 3: 运行质量门禁**

Run: `npm run check:quality`
Expected: 语法、内联样式、覆盖率（行 75%、分支 80%、函数 80%）全部通过。

- [ ] **Step 4: 构建并校验两个包**

Run: `npm run package && npm run verify:package && npm run package:server && npm run verify:package:server`
Expected: 全部通过；扩展包不含 `server/`、`cli/`、`mcp/`、`node:sqlite`。

- [ ] **Step 5: 按 spec §15.2 逐条核对自动化覆盖**

| # | 验收项 | 自动化位置 |
| --- | --- | --- |
| 1 | `npm test` 全绿 | `npm test` |
| 2 | Web「快速新增 → 安排日期 → 完成」 | `tests/e2e-web/core.spec.js`：`快速新增、安排今天并完成` |
| 3 | CLI 与 Web 同一数据；重复任务生成下一实例；父任务子任务确认 | `tests/cli/cli-task-commands.test.js`：`CLI 与 Web/HTTP 读写同一数据目录`、`done 完成重复任务时生成下一实例`、`done 对含未完成子任务的父任务：默认拒绝，--force 级联完成` |
| 4 | 扩展备份 `--replace` 数量一致；旧版 v2 模板可导入 | `tests/cli/cli-backup-doctor.test.js`：`import 扩展备份后数量一致，旧版 v2 模板可导入并可导出` |
| 5 | 服务器关闭时 CLI 可读写；运行时导入被拒绝 | `tests/cli/cli-task-commands.test.js`（独立 `--data-dir` 读写）+ `tests/cli/cli-backup-doctor.test.js`：`服务器运行时拒绝导入` |
| 6 | 并发写同一任务返回 revision 冲突（退出码 4） | `tests/cli/cli-concurrency.test.js` |
| 7 | Web 删除分类/标签后任务归属与事件一致 | `tests/e2e-web/core.spec.js`：`Web 删除分类与标签后任务归属被清空并生成事件` |
| 8 | 扩展 zip 不含 `server/`、`cli/`、`mcp/`、`node:sqlite` | `npm run verify:package`（Task 1/20） |
| 9 | 严格 CSP 下空状态插画正常、无 CSP 违规 | `tests/e2e-web/core.spec.js`：`空状态插画在严格 CSP 下显示且无 CSP 违规` |

任何一条没有对应用例，先在所属任务补测试再继续；不允许只靠手动点击作为唯一证据。

- [ ] **Step 6: 手动补充验收**

在自动化之外，实际启动一次并走完交互闭环：

```bash
npm run serve
npm run cli -- add "验收任务" --date today
npm run cli -- list today
```

并在浏览器打开 `http://127.0.0.1:4317/dashboard/` 完成新增、安排、完成、撤销。

- [ ] **Step 7: 修复失败并重复验证**

任何失败都先补测试再修实现；禁止通过放宽断言、跳过 E2E 或提高 `busy_timeout` 掩盖问题。每轮修复后重新运行 `npm test`。

- [ ] **Step 8: 提交最终修复**

```bash
git add -A
git commit -m "测试：完成多运行时 P1 全量验证"
```

- [ ] **Step 9: 合并到 main**

先找到 main 所在工作树：

```bash
git worktree list --porcelain
```

若当前分支就是 `main`，直接合并功能分支；否则在 main 所在工作树执行：

```bash
git -C "<main-worktree-path>" merge --no-ff feature/multi-runtime-p1
```

冲突时在 main 工作树解决，运行 `npm test` 后提交合并。

- [ ] **Step 10: 合并后复验**

Run: `git -C "<main-worktree-path>" status --short && git -C "<main-worktree-path>" log -1 --oneline`
Expected: 工作区干净；最新提交为合并提交；`npm test` 在 main 工作树再次通过。

- [ ] **Step 11: 不发布 Release**

P1 合并后不自动打 tag 或创建 GitHub Release；发布按 `AGENTS.md` 的版本与发布流程在独立任务中执行。

---

## Self-Review

- **Spec coverage**：P1 前置条件（Task 1-5）、仓储契约（Task 6）、SQLite（Task 7-11）、HTTP（Task 12-14）、Web（Task 15-16）、CLI（Task 17-19）、导入/导出（Task 19）、打包/文档（Task 20）、验收/合并（Task 21）；spec §15.2 九条验收的自动化映射见 Task 21 Step 5。
- **占位符**：计划中所有代码步骤都给出可执行代码或精确 SQL/命令；未使用 TBD/TODO。
- **类型一致性**：`openDatabase({ dataDir })` 是异步函数并直接返回 connection；`createSqliteRepositories({ connection })`；`createHttpServer({ repositories, version, staticRoot, commandHandler })`；`mountDashboard({ services, runtime })`；`runCli(argv, io)`、`exitCodeFor(error)`；`registerRepositoryContract` 的 `createRepositories()` 可返回 `dispose`。
- **契约实现覆盖**：InMemory（Task 6）、IndexedDB（Task 6，复用抽出的 `IndexedDbFake`）、SQLite（Task 11）、HTTP（Task 14，真实服务器 + 临时端口）四个实现跑同一套 `repository-suite.js`。
- **Review Focus 对应测试**：旧模板（Task 10 模板测试 + Task 19 导入 + 数量核对）、并发 revision（Task 8/9 + Task 18 `--expect-revision` 与两进程并发测试）、SQLITE_BUSY（Task 7 `withBusyRetry` + Task 17 退出码 5）、路径穿越（Task 12 + Task 19 目录导出）、HTTP 跨源/超限（Task 12）、隐藏路由（Task 5 + Task 16）、Web 删除分类/标签（Task 16）、严格 CSP 空状态（Task 16）。



