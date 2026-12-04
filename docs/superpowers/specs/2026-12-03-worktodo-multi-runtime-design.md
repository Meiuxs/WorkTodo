# WorkTodo 多运行时架构设计：扩展 / Web / CLI / MCP

- 日期：2026-12-03
- 状态：待审阅（已根据独立架构评审修订）
- 关联文档：`AGENTS.md`、`CONTEXT.md`、`docs/adr/0002-multi-runtime-architecture.md`
- 适用版本：WorkTodo v1.10.0 之后的多运行时版本

## 0. 修订说明

本版根据一次独立架构评审重写，重点修正了以下问题：

1. 仓储端口中有两个方法依赖 `createEvent` 回调，JSON 无法直接传输；改为 HTTP 例外命令，由服务器生成事件。
2. `undefined` 参数经 JSON 变成 `null`，会破坏默认参数与空值语义。
3. Blob 标记会与用户数据（如 `event.detail`）碰撞；改为只对已知字段编解码。
4. “导入在单事务内完成”与现有 `BackupService` 多次提交不符；改为服务器侧共享事务作用域，并要求导入前停止服务器。
5. 旧版 v2 重复模板缺少必填字段，逐列 NOT NULL schema 会拒绝它们；改为 JSON 文档列 + 物化索引列。
6. 迁移在事务外读取 `user_version`，存在并发建表竞态；改为事务内重读。
7. 目录备份的 `blobs/<resourceId>` 存在路径穿越风险；增加 UUID 与路径归属校验。
8. 现有 InMemory 测试替身不满足仓储契约；先升级替身，再抽共享契约 runner。
9. Dashboard 缺少共享装配层；新增 `src/dashboard/app.js`，两个运行时只注入依赖。
10. CSP 与现有内联样式冲突；P1 重构内联样式并保持严格 CSP。
11. P1 只支持回环监听，非回环明文 HTTP 延后到有 HTTPS 方案时再做。
12. Web E2E 改为每个用例独立数据目录与服务器，保证全局计数与并发断言可验证。

## 1. 背景

WorkTodo 目前是一个 Manifest V3 浏览器扩展：界面在 Popup 与 Dashboard，数据在 IndexedDB，设置与轻量元数据在 `chrome.storage.local`。领域层与应用服务层已经相对独立，仓储层通过构造函数注入，测试中存在内存仓储实现与仓储契约测试。

新的目标是让 WorkTodo 不再只是扩展：

1. 提供本地 Web 服务器，浏览器打开即可使用完整工作台，并以文件型 SQLite 持久化。
2. 提供 CLI，便于脚本、终端和受限环境使用。
3. 为后续把任务能力包装给 AI 使用做准备，AI 通过 MCP 工具调用。
4. 扩展继续保留离线能力，不被服务器绑架。

## 2. 目标与非目标

### 2.1 目标

1. 以本地 SQLite 文件作为服务器侧唯一数据源，Web、CLI、MCP 共享同一套领域与应用服务。
2. 提供完整 Web 工作台，复用现有 Dashboard 的视图与交互，不重写界面。
3. 提供 `worktodo` CLI 与 stdio MCP server；两者都不依赖服务器进程常驻。
4. 扩展保持现状：IndexedDB、离线可用、权限不变；通过现有备份 JSON 与服务器手工互通。
5. 现有 `npm test` 的门禁能力不下降，扩展发布包不引入 Node 专属代码。

### 2.2 非目标（本期明确不做）

- 扩展与服务器之间的实时同步、双向合并或自动冲突解决。
- 多用户、账号体系、权限模型、公网部署。
- 桌面原生打包、系统托盘、后台常驻守护进程。
- Web 端的「引用本机路径」文件资料模式。
- AI 直接执行永久删除、整库替换导入或清空全部数据。
- P1 的非回环监听与局域网访问；等有 HTTPS 或明确可信网络方案后再做。

### 2.3 约束与假设

- 单用户使用，服务器只绑定回环地址。
- 服务器、CLI、MCP 的运行环境为 Node.js 24 LTS 或更高版本，零第三方运行依赖。
- 扩展继续面向 Chromium 110+，`manifest.json` 权限保持 `["storage"]`。
- 所有进程使用同一台机器的本地时区解释「今天」；跨时区场景必须显式传日期。
- 扩展的 IndexedDB（数据库版本 4）与服务器的 SQLite（schema 版本 1）是两套独立存储，互不自动同步。
- **P1 前置条件**：在 UOS/ARM64 目标环境验证 Node 24 可安装、可运行，并记录最低 glibc 要求；未验证前不得把服务器包列为可用发布物。

## 3. 核心原则

1. **SQLite 文件是服务器侧唯一数据源。** Web、CLI、MCP 共享同一个数据库文件和同一套仓储契约。
2. **HTTP 不是唯一业务入口。** HTTP 是 Web 工作台的内部传输层，不承诺对外稳定；对外的语义契约由 MCP 工具承担。
3. **业务规则只有一份。** `src/domain/` 与 `src/services/` 被四种运行时复用；差异只存在于仓储实现与运行时适配。
4. **扩展是独立离线副本。** 扩展不依赖服务器；两端通过备份 JSON 手工迁移，界面必须明确说明这一点。
5. **默认安全。** 只监听回环地址、启动即生成 token、严格校验来源与 Host、静态资源白名单、请求体限额。
6. **导入必须可恢复。** 服务器导入在单一写事务内完成；CLI 与目录导入执行前必须停止服务器，避免覆盖并发编辑；Web 导入通过服务器 HTTP 备份端点在运行中执行（见 §12.1）。

## 4. 架构总览

```
┌──────────────────────────────────────────────────────────────┐
│                        共享核心（src/）                        │
│  domain/          纯领域：任务、日期、资料、重复模板、错误        │
│  services/        应用服务：任务、查询、统计、总结、备份、标签    │
│  data/            仓储端口契约 + IndexedDB 适配器（扩展）        │
│  dashboard/       视图、控制器与共享装配（扩展、Web 共用）        │
└───────────────┬──────────────────────────┬───────────────────┘
                │                          │
   ┌────────────▼─────────┐     ┌──────────▼──────────────────┐
   │  扩展（src/）         │     │  Node 侧（server/ cli/ mcp/）│
   │  Popup / Dashboard    │     │  SQLite 仓储 + HTTP + CLI    │
   │  IndexedDB            │     │  MCP（stdio）                │
   │  chrome.storage.local │     │  数据目录：worktodo.db       │
   └──────────────────────┘     └──────────┬──────────────────┘
                                           │
                              ┌────────────▼────────────┐
                              │ Web 工作台（浏览器）      │
                              │ 复用 src/dashboard 视图   │
                              │ HTTP 仓储适配器           │
                              └─────────────────────────┘
```

### 4.1 运行时矩阵

| 运行时 | 界面 | 数据通道 | 设置存储 | 版本来源 |
| --- | --- | --- | --- | --- |
| 扩展 | Popup + Dashboard | IndexedDB | `chrome.storage.local` | `manifest.json` |
| Web 工作台 | Dashboard 视图 | HTTP 仓储适配器 → SQLite | HTTP → SQLite | `/api/v1/config` |
| CLI | 终端 | 进程内 services + SQLite | SQLite | `package.json` |
| MCP | stdio JSON-RPC | 进程内 services + SQLite | SQLite | `package.json` |

## 5. 模块与目录

```
src/                          共享核心 + 扩展（全量进入扩展包）
  domain/                     纯领域，不修改职责
  services/                   应用服务，不修改职责
  data/                       IndexedDB 仓储适配器；新增 contracts.js
  data/contracts.js           仓储端口契约、能力常量、错误序列化约定
  dashboard/                  视图、控制器、样式入口
  dashboard/index.js          运行时探测与动态入口选择
  dashboard/app.js            共享装配：DOM 事件、路由、快速新增、Toast、对话框
  dashboard/main-extension.js 扩展装配：IndexedDB 仓储 + chrome runtime
  web/                        Web 装配：HTTP 仓储、运行时垫片、main.js
  popup/ background/ welcome/ 扩展专属，Web 不加载

server/                       新增，不进入扩展包
  storage/sqlite/             schema、迁移、连接、事务作用域、仓储适配器
  http/                       路由、静态资源、安全校验、错误映射、事件工厂
  app.js                      组装 services + SQLite + HTTP
  main.js                     serve 入口

cli/                          新增，不进入扩展包
  main.js                     参数解析与命令分发
  commands/                   每个命令一个模块，导出可测试的处理函数
  output.js                   人类可读与 JSON 输出

mcp/                          新增，不进入扩展包
  main.js                     stdio 循环与 JSON-RPC 分发
  tools/                      工具定义与处理器

tests/
  contract/                   可复用的仓储契约 runner
  server/ cli/ mcp/           Node 侧测试
  e2e-web/                    Web 工作台 Playwright 测试
```

取舍说明：

- 服务端代码放顶层 `server/`、`cli/`、`mcp/`，因为 `scripts/package.mjs` 会全量打包 `src/`，避免 `node:sqlite` 等 Node 专属模块进入扩展包。
- `src/web/` 属于浏览器代码，会进入扩展包但不会被扩展加载；放在 `src/` 下是为了让静态资源相对路径与现有视图导入保持一致。
- `dashboard/index.js` 只做环境探测（`globalThis.chrome?.runtime?.id`），通过动态 `import()` 选择入口，避免 Web 端加载 IndexedDB 模块。
- **`dashboard/app.js` 是这次拆分的关键**：现有 `index.js` 中约 500 行共享 DOM 装配移入 `app.js`，它接收仓储、服务、runtime 与能力位；`main-extension.js` 与 `web/main.js` 只负责构造依赖。禁止把共享装配复制两份。
- CLI 命令处理函数与 `process.argv` 解析分离，便于在进程内测试覆盖率；只有少量子进程冒烟测试。

## 6. 仓储端口

### 6.1 端口范围

端口由现有仓储类的公开方法定义，共 50 个方法（含 `ResourceRepository.countsForTasks`）：

| 端口 | 方法数 | 关键语义 |
| --- | --- | --- |
| `TaskRepository` | 24 | 任务、分类、事件的原子写入；`revision` 乐观并发；搜索索引 |
| `TagRepository` | 5 | 标签唯一名称；删除标签时批量移除任务的 `tagIds` 并递增 revision |
| `RecurringTemplateRepository` | 5 | 模板与首个实例同事务创建 |
| `ResourceRepository` | 12 | 资料、任务关联、文件副本 Blob、任务资料数量统计 |
| `SettingsRepository` | 4 | 设置与元数据的键值存取 |

`data/contracts.js` 不引入运行时逻辑，只集中描述：

- 每个方法的入参、返回值、可空性与抛错类型；
- 必须保持的排序规则；
- 必须映射为 `ConstraintError` 的底层错误；
- 返回对象必须是独立快照（避免调用方修改影响存储）；
- HTTP 不适用的方法例外。

### 6.2 不可直接序列化的方法

以下两个方法接收 `createEvent` 回调，JSON 无法携带函数：

- `TaskRepository.deleteCategoryAndMoveTasks(categoryId, destinationCategoryId, { updatedAt, createEvent })`
- `TagRepository.deleteAndDetach(id, { updatedAt, createEvent })`

处理方式：

- 本地实现（IndexedDB、InMemory、SQLite 进程内）继续接收并调用回调。
- HTTP 适配器忽略回调，只发送 `{ updatedAt }` 与实体 ID。
- 服务器 HTTP 层为这两个命令提供事件工厂：使用 `createTaskEvent`、`generateId` 与 `updatedAt` 生成与 `TaskService.deleteCategory` / `TagService.deleteAndDetach` 相同字段的事件。
- 契约测试必须覆盖这两个命令经 HTTP 后的任务 `tagIds` / `categoryId`、revision、事件 detail 与本地实现一致。
- `deleteCategoryAndMoveTasks` 返回 `{ task, event }[]`，可直接 JSON 序列化；`deleteAndDetach` 无返回值，HTTP 适配器把 `null` 转回 `undefined`。

### 6.3 参数与返回值序列化

- HTTP 适配器发送前移除参数数组尾部的 `undefined`；服务端用 `...args` 调用方法，使默认参数生效。
- `undefined` 返回值序列化为 `null`；以下方法在客户端把 `null` 转回 `undefined`：
  - `tasks.get`、`tasks.findByOccurrenceKey`、`tasks.getCategory`
  - `tags.get`、`templates.get`、`resources.get`
  - `settings.getSettings`、`settings.getMetadata`
- 声明为无返回值的方法（`tasks.replaceAll`、`resources.replaceAll`、`tags.deleteAndDetach`）在客户端把 `null` 转回 `undefined`，避免调用方误判。
- 空数组入参（如 `getMany([])`、`listEventsByOccurredAt(..., [])`）必须直接返回空结果，不生成 `IN ()`。
- HTTP 白名单显式枚举 Web 需要的方法，不按原型自动生成，避免暴露 `constructor` 等成员；完整规则见 8.2。

### 6.4 行为契约

所有适配器必须满足：

1. **排序**：对象仓库读取按主键升序；索引读取按索引键升序、相同键按主键升序。各查询的具体排序见 7.3。
2. **唯一约束**：`tasks.occurrenceKey` 唯一但允许多个 `NULL`；`tags.name` 唯一。重复插入必须抛出 `name === 'ConstraintError'` 的错误，供 `createIfOccurrenceAbsent` 捕获。
3. **事务原子性**：任务与事件、搜索索引、分类迁移、永久删除、模板与首实例必须在单个事务内完成；任一步失败整体回滚。
4. **乐观并发**：`TaskRepository.update`、`TaskRepository.permanentlyDelete`、`TaskRepository.deleteCreated`、`ResourceRepository.update` 必须校验 `expectedRevision`，不匹配时抛出 `ConflictError`，不得静默覆盖。
5. **快照隔离**：返回值必须深拷贝，调用方修改不得影响后续读取。
6. **空值语义**：`get` 类方法在记录不存在时返回 `undefined`，不得抛错。
7. **对象形状**：返回对象必须与 IndexedDB 实现一致，包括可选字段是否出现、`resource.blob`、`resource.copyIncluded` 等派生字段。
8. **写入语义**：`create` 使用插入语义，重复主键/唯一键报 `ConstraintError`；`replaceAll` 使用覆盖语义，重复 ID 不报错。
9. **错误类型兼容**：`RecurringTemplateRepository.createWithTask` 在 `event.taskId` 不一致时继续抛 `TypeError`（与现有实现一致），HTTP 映射为 `VALIDATION`；其余校验错误使用 `ValidationError`。
10. **undefined 键**：写入前按 JSON 可表达的形状归一化；领域对象使用显式 `null`/默认值，不依赖值为 `undefined` 的键。读取时再经 `materializeTaskRelationships` 补齐关系字段。

### 6.5 四种实现

| 实现 | 使用方 | 说明 |
| --- | --- | --- |
| IndexedDB 适配器 | 扩展 | 保持现有 `src/data/*.js` 行为 |
| InMemory 适配器 | 单元测试 | 现有 `tests/helpers/fakes.js`，P1 先升级到契约一致 |
| SQLite 适配器 | 服务器、CLI、MCP | 新增，唯一写入磁盘的实现 |
| HTTP 适配器 | Web 工作台 | 浏览器侧，方法调用转 JSON 请求 |

P1 开始前必须先修正 InMemory 替身：

- `listByParent` 按 id 排序，而不是 `createdAt`；
- 模板、标签列表按 id 排序，而不是插入顺序；
- 重复标签名抛 `ConstraintError`，而不是普通 `Error`；
- 增加 `InMemoryResourceRepository`，覆盖资料与 Blob 形状。

修正后，四种实现共用同一套契约测试 runner。

## 7. SQLite 设计

### 7.1 文件、目录与 PRAGMA

- 数据目录：
  - Windows：`%LOCALAPPDATA%\WorkTodo`
  - Linux/UOS：`${XDG_DATA_HOME:-~/.local/share}/worktodo`
  - macOS：`~/Library/Application Support/WorkTodo`
- 目录内容：`worktodo.db`、`worktodo.db-wal`、`worktodo.db-shm`、`backups/`、`server.lock`、`migration.lock`。
- 目录权限尽量设为 `0700`，数据库文件 `0600`；Windows 上忽略权限位。
- 连接初始化顺序：
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = OFF;
  ```
- 不启用外键：备份导入可能不保证插入顺序；关联完整性由仓储逻辑、契约测试与 `doctor` 的一致性检查保证。
- 优先级：`--data-dir` > `WORKTODO_DATA_DIR` > 平台默认目录。第一期不引入配置文件。

### 7.2 Schema（`PRAGMA user_version = 1`）

实体表采用 **JSON 文档列 + 物化索引列**：`data` 保存完整对象，物化列只用于索引与排序。这样读取时能还原 JSON 可表达的字段，兼容旧模板与旧任务；新增非索引字段不需要改 schema。

```sql
CREATE TABLE tasks (
  id            TEXT PRIMARY KEY,
  data          TEXT NOT NULL,          -- 完整任务对象 JSON
  tagIds        TEXT NOT NULL,          -- JSON 数组，供 json_each 查询
  scheduledDate TEXT,
  lifecycle     TEXT NOT NULL,
  completedAt   TEXT,
  createdAt     TEXT NOT NULL,
  categoryId    TEXT,
  trashedAt     TEXT,
  parentId      TEXT,
  seriesId      TEXT,
  occurrenceKey TEXT UNIQUE             -- 多个 NULL 合法
);
CREATE INDEX idx_tasks_scheduledDate ON tasks(scheduledDate);
CREATE INDEX idx_tasks_lifecycle     ON tasks(lifecycle);
CREATE INDEX idx_tasks_completedAt   ON tasks(completedAt);
CREATE INDEX idx_tasks_createdAt     ON tasks(createdAt);
CREATE INDEX idx_tasks_categoryId    ON tasks(categoryId);
CREATE INDEX idx_tasks_trashedAt     ON tasks(trashedAt);
CREATE INDEX idx_tasks_parentId      ON tasks(parentId);
CREATE INDEX idx_tasks_seriesId      ON tasks(seriesId);

CREATE TABLE categories (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  taskId TEXT NOT NULL,
  occurredAt TEXT NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX idx_events_taskId     ON events(taskId);
CREATE INDEX idx_events_occurredAt ON events(occurredAt);

CREATE TABLE tags (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  data TEXT NOT NULL
);

CREATE TABLE recurring_templates (
  id TEXT PRIMARY KEY,
  active INTEGER NOT NULL,
  data TEXT NOT NULL
);
CREATE INDEX idx_templates_active ON recurring_templates(active);

CREATE TABLE resources (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  updatedAt TEXT NOT NULL,
  storageMode TEXT,
  data TEXT NOT NULL
);
CREATE INDEX idx_resources_type        ON resources(type);
CREATE INDEX idx_resources_updatedAt   ON resources(updatedAt);
CREATE INDEX idx_resources_storageMode ON resources(storageMode);

CREATE TABLE resource_blobs (
  id TEXT PRIMARY KEY,
  blob BLOB NOT NULL
);

CREATE TABLE task_resources (
  taskId TEXT NOT NULL,
  resourceId TEXT NOT NULL,
  position INTEGER NOT NULL,
  createdAt TEXT NOT NULL,
  PRIMARY KEY (taskId, resourceId)
);
CREATE INDEX idx_task_resources_taskId     ON task_resources(taskId);
CREATE INDEX idx_task_resources_resourceId ON task_resources(resourceId);

CREATE TABLE search_grams (
  gram TEXT NOT NULL,
  task_id TEXT NOT NULL,
  PRIMARY KEY (gram, task_id)
) WITHOUT ROWID;
CREATE INDEX idx_search_grams_task ON search_grams(task_id);

CREATE TABLE app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
```

写入规则：

- 每个实体先经过现有领域校验，再 `JSON.stringify` 写入 `data`；物化列从对象中提取。
- 任务读取时 `JSON.parse(data)` 后调用 `materializeTaskRelationships`，与 IndexedDB 读取一致。
- 布尔字段在 JSON 中保持 `boolean`；`recurring_templates.active` 额外以 `data.active === true ? 1 : 0` 物化为 `0/1` 用于索引；缺失时按 0 建索引，读取仍以 `data` 为准，不改变旧模板内容。
- `JSON.stringify` 会丢弃值为 `undefined` 的键；写入前先做一次 `JSON.parse(JSON.stringify(...))` 归一化，领域对象使用显式 `null`/默认值，读取结果与 IndexedDB 在显式空值字段上的形状一致。
- 资料 `data` 保存 `metadata(resource)` 的形状：`blob: null`、`copyIncluded` 与 IndexedDB 实现一致。

`tagIds` 查询使用 JSON1：

```sql
SELECT data FROM tasks
WHERE EXISTS (SELECT 1 FROM json_each(tasks.tagIds) WHERE json_each.value = ?)
ORDER BY id ASC;
```

已实测 Node 24 的 `node:sqlite` 支持 JSON1、FTS5、`backup()`、WAL 与 `busy_timeout`；搜索仍按 7.5 复刻 gram 索引，不依赖 FTS5。

### 7.3 查询排序

| 方法 | 排序 |
| --- | --- |
| `list(criteria)` | `ORDER BY id ASC`，再按 criteria 过滤 |
| `listByLifecycle` | `ORDER BY id ASC` |
| `listScheduled` | `ORDER BY scheduledDate ASC, id ASC` |
| `listCompleted` / `listCreated` | `ORDER BY 时间列 ASC, id ASC`，区间上界开 |
| `listTrashed` | `ORDER BY trashedAt ASC, id ASC` |
| `listByParent` | `ORDER BY id ASC` |
| `getMany(ids)` | 保持入参顺序，过滤不存在的记录 |
| `listEventsByOccurredAt` | `ORDER BY occurredAt ASC, id ASC`，上界开 |
| `listCategories` / `listTags` / `list`（模板） | `ORDER BY id ASC` |
| `ResourceRepository.list` | 全量读取后在内存过滤，按 `updatedAt DESC, id ASC` 排序 |
| `listForTask` / `listTaskIds` | 按 `position ASC, resourceId ASC` |
| `exportAll` | 各实体按主键升序；`task_resources` 按 `(taskId, resourceId)` 升序 |
| `search` | 候选任务按 id 升序，再走子串校验 |

### 7.4 事务与事务作用域

本地仓储方法各自开启事务；服务器侧增加共享事务作用域：

- `server/storage/sqlite/connection.js` 提供 `withTransaction(fn, mode = 'IMMEDIATE')`。
- 适配器方法检测当前连接是否存在活动事务：有则加入，无则自行开启并提交/回滚。
- 服务器导入、导出、迁移使用外层事务作用域，使任务、资料、设置、搜索索引共享同一事务。
- 扩展的 `BackupService` 保持现有多次提交与补偿回滚；服务器侧通过外层作用域获得原子性。

| 操作 | 写入内容 |
| --- | --- |
| `create` | task、event、`search_grams` |
| `update` | 校验 revision、更新 task、event、重建 `search_grams` |
| `permanentlyDelete` | 校验 revision 与回收站状态、删子任务检查、events、task_resources、`search_grams`、task |
| `deleteCreated` | 校验 revision 与 todo 状态、events、`search_grams`、task |
| `ResourceRepository.update` | 校验 revision、更新元数据、替换或删除 `resource_blobs` 副本 |
| `ResourceRepository.delete` | 删除关联、资料元数据与 Blob 副本 |
| `ResourceRepository.attachTask` | 校验任务与资料存在，按任务当前关联数追加 `position` |
| `deleteCategoryAndMoveTasks` | 批量更新任务分类与 revision、写事件、重建索引、删分类 |
| `createWithTask` | 模板、任务、事件、`search_grams` |
| `deleteAndDetach`（标签） | 批量更新任务 `tagIds` 与 revision、写事件、重建索引、删标签 |
| `TaskRepository.replaceAll` | 清空 tasks/categories/events/tags/recurring_templates/search_grams 后重建 |
| `ResourceRepository.replaceAll` | 清空 resources/task_resources/resource_blobs 后重建 |

### 7.5 搜索

- 复用 `src/data/search-index.js` 的 `createSearchIndexRecord`、`querySearchGrams`、`normalizeSearchText`。
- P1 把 `normalizeSearchText`、`normalizeSearchQuery` 与资料文本搜索的 `toLocaleLowerCase()` 改为 `toLowerCase()`，消除浏览器与 Node 默认 locale 不一致导致的结果差异；补中文与土耳其语字符用例。
- 写入时把 `grams` 展开为 `search_grams` 行；删除或更新任务时先删后写。
- 查询时对每个 gram 取 `task_id` 集合求交集；候选按 id 升序读取任务；再用 `normalizeSearchText(title, description).includes(query)` 做最终过滤，并排除回收站任务。
- 空查询等价于返回全部未回收站任务，按 id 升序。
- 该实现保证与扩展的搜索结果顺序和内容一致。

### 7.6 文件副本与资料形状

- `storageMode = 'copy'` 的资料，Blob 存入 `resource_blobs`，与元数据同事务写入。
- 读取 `get(id,{includeBlob:true})` 时按资料的 `mimeType` 把 `Uint8Array` 还原为 `Blob`；`exportAll({includeBlobs:true})` 同样返回 Blob。
- `get`、`list`、`exportAll({includeBlobs:false})` 返回 `metadata` 形状：`blob: null`、`copyIncluded` 与 IndexedDB 实现一致。
- 单文件上限沿用 20MB；`resource_blobs` 不参与 `exportAll({includeBlobs:false})`。
- Web 端只允许上传副本；扩展继续支持引用模式。引用模式的资料导入服务器后仅保留元数据，无法打开本地路径。

### 7.7 设置与元数据

- 键 `settings`、`metadata` 存于 `app_state`，值为 JSON。
- 禁止把任务数组写入设置；沿用 `SettingsRepository` 现有的 `assertNoTaskArray` 保护。
- 备份导入/导出时间等元数据继续由 `BackupService` 写入。

### 7.8 迁移与版本门禁

- 代码内维护 `SERVER_SCHEMA_VERSION = 1` 与迁移函数数组。
- 打开数据库时：
  1. 打开连接并设置 7.1 的 PRAGMA。
  2. 读取 `PRAGMA user_version`；大于代码版本时拒绝打开，提示「数据库由更高版本的 WorkTodo 创建，请升级后再试」。
  3. 小于代码版本时，先检查 `server.lock`：存在存活服务器时，CLI/MCP 拒绝自动迁移并提示先停止服务器；服务器自身启动时负责迁移。
  4. 用 `open(..., 'wx')` 获取 `migration.lock`，串行化迁移；陈旧锁按 7.9 的规则回收。迁移锁与服务器锁分开，避免把「正在运行」和「正在迁移」混为一谈。
  5. 再次读取 `user_version`，另一进程可能已完成迁移。
  6. 仍需迁移时，先用 `node:sqlite` 的 `backup()` 生成一致性快照到 `backups/pre-migration-v<from>-<YYYYMMDD-HHmmss>.db`；WAL 模式下不能直接复制 `.db`。快照失败则中止迁移。
  7. 每个迁移步骤在 `BEGIN IMMEDIATE` 中重新读取 `user_version`：已达标则跳过，否则执行迁移并写入新版本，然后提交。这样即使迁移锁被陈旧回收，也不会重复建表。
  8. 释放 `migration.lock`。
- 迁移必须在没有其他 WorkTodo 写入进程时进行；`server.lock` 只覆盖服务器，CLI 迁移前应由用户确认没有其他 CLI/MCP 正在写。`doctor` 输出迁移锁与 schema 状态，便于排查。
- 升级服务器代码前应先停止正在运行的服务器；旧进程只在启动时读取 schema 版本，不会热感知新 schema。
- `worktodo doctor` 输出 schema 版本、迁移状态、`PRAGMA integrity_check`、服务器锁与迁移锁状态；`doctor` 只读，不触发迁移。

### 7.9 并发与锁

- WAL 模式允许一写多读；写写由 SQLite 串行化。
- 写入遇到 `SQLITE_BUSY`：先依赖 `busy_timeout=3000`；仍失败时最多重试 3 次，间隔 50ms、150ms、350ms，带小幅随机抖动。
- 重试耗尽后返回内部错误，退出码 5，提示「另一进程正在写入，请稍后重试」。
- 服务器启动时用 `open(..., 'wx')` 原子创建 `server.lock`，内容为 PID、启动时间、实例 ID 与数据目录；已存在且 PID 存活时拒绝启动。
- 陈旧锁回收：PID 不存在才回收；PID 存在但无法确认是 WorkTodo 时，拒绝启动并提示手动检查，不自动抢占。
- 服务器收到 SIGINT/SIGTERM 或正常退出时删除锁文件。
- 端口占用与数据目录锁分别报错，不复用同一条错误信息。
- 同一 SQLite 连接是同步 API，会阻塞事件循环；单用户本地场景接受这一限制，长事务只发生在导入、导出与迁移。

## 8. HTTP 服务

### 8.1 启动

- 命令：`worktodo serve [--port 4317] [--host 127.0.0.1] [--open] [--data-dir <path>]`。
- 默认端口 `4317`，避开 README 预览使用的 `4173`；`--port 0` 选择临时端口。
- `--host` 只接受 `127.0.0.1`、`localhost`、`::1`；其他值直接拒绝。P1 不支持非回环监听。`localhost` 归一化为 `127.0.0.1` 绑定与输出，避免 IPv4/IPv6 解析差异。
- 启动时生成 32 字节随机 token；不提供命令行 token 参数，token 不写入磁盘与日志。
- 启动后向 stdout 输出一行机器可读地址：`WORKTODO_LISTENING http://127.0.0.1:<port>/`，供测试与脚本解析；其余日志写 stderr。
- 默认不自动打开浏览器；`--open` 才调用系统默认浏览器。
- 不输出请求体、任务标题或资料内容；`--verbose` 只记录方法名与耗时。

### 8.2 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 302 跳转到 `/dashboard/` |
| GET | `/dashboard/` | 返回 `src/dashboard/index.html` |
| GET | `/api/v1/config` | 返回 `{version, token, mode:"web"}`；同源、无 CORS 头、`Cache-Control: no-store` |
| POST | `/api/v1/data` | 仓储指令端点 |
| GET/HEAD | `/dashboard/*`、`/domain/*`、`/services/*`、`/shared/*`、`/styles/*`、`/data/*`、`/web/*` | 白名单静态资源 |

静态路径以 `src/` 为根：`/dashboard/index.html` 对应 `src/dashboard/index.html`，`/dashboard/` 返回其中的 `index.html`；`index.js` 内的相对导入因此能正确解析为 `/domain/*`、`/services/*` 等白名单路径。`/popup/*`、`/background/*`、`/welcome/*` 一律返回 404。

静态响应：

- MIME 必须正确：`.js` 为 `text/javascript; charset=utf-8`，`.css` 为 `text/css; charset=utf-8`，`.html` 为 `text/html; charset=utf-8`，`.json` 为 `application/json; charset=utf-8`，`.svg` 为 `image/svg+xml`。
- HTML 使用 `Cache-Control: no-store`；JS/CSS 使用 `Cache-Control: no-cache`，配合 ETag/Last-Modified 重新验证，避免升级后加载旧模块。
- `HEAD` 返回与 `GET` 相同的头部，不返回 body；`OPTIONS` 返回 405。

`/api/v1/data` 请求：

```json
{
  "repo": "tasks",
  "method": "create",
  "args": [{ "id": "...", "title": "..." }, { "id": "...", "taskId": "..." }]
}
```

- `repo` 允许值：`tasks`、`tags`、`templates`、`resources`、`settings`。
- `POST` 必须使用 `Content-Type: application/json`，否则返回 415；避免表单型跨源请求绕过预检。
- `method` 必须在显式白名单内；未知方法返回 400。
- 白名单按 Web 实际使用枚举，不追求覆盖全部 50 个方法；`replaceAll`、带 Blob 的 `exportAll` 与导入导出方法不暴露给 HTTP，避免把整库替换能力开放给页面。
- 成功：`{"ok": true, "result": ...}`；`undefined` 序列化为 `null`。
- 失败：`{"ok": false, "error": {"name": "...", "code": "...", "message": "...", "taskId": "..."}}`。

### 8.3 错误映射

| 端口错误 | `code` | HTTP 状态 |
| --- | --- | --- |
| `ValidationError` | `VALIDATION` | 400 |
| `TransitionError` | `TRANSITION` | 400 |
| `ConstraintError` | `CONSTRAINT` | 409 |
| `ConflictError` | `CONFLICT` | 409 |
| `TypeError`（参数形状错误） | `VALIDATION` | 400 |
| 未知错误 | `INTERNAL` | 500 |

浏览器侧 HTTP 适配器根据 `name` 重建 `ValidationError`、`TransitionError`、`ConflictError`、`ConstraintError`，保证现有视图与 `createIfOccurrenceAbsent` 的错误处理分支不需要改。`get` 类方法的 `null` 在适配器内转回 `undefined`；可空方法清单见 6.3。

`ConflictError` 的字段名沿用 `taskId`；资源场景下值为 `resourceId`。P1 在错误对象上补充 `entityId` 与 `entityType`，同时保留 `taskId` 兼容现有代码。

500 响应只返回通用文案，不回显 SQLite 错误、SQL 或任务内容；详细错误写 stderr。

### 8.4 Blob 编码

- 只对协议中已知字段编解码，不做递归扫描，避免与用户数据（如 `event.detail.__type`）碰撞：
  - 请求：`resources.create` / `resources.update` 的 `args[0].blob`。
  - 响应：`resources.get(id,{includeBlob:true})`、`resources.create`、`resources.update` 返回对象的 `blob`。
- 编码格式：`{"__worktodoBlob": true, "mimeType": "...", "base64": "..."}`。
- 服务器解码为 Node 24 的全局 `Blob`，使领域层的 `instanceof Blob` 校验继续生效；SQLite 适配器再转为 `Uint8Array` 存入 BLOB。
- 单文件上限 20MB；含 Blob 的请求体上限 32MB（base64 膨胀后）。无 Blob 的 JSON 请求体上限 1MB。
- 超限返回 413，并在错误信息中说明上限。
- 增加往返测试：`event.detail` 含 `__worktodoBlob` 字段时不得被误转成 Blob。

### 8.5 安全模型

- 只绑定回环地址：`127.0.0.1`、`localhost`、`::1`；非回环值直接拒绝启动。
- 启动时生成 32 字节随机 token，仅通过同源 `/api/v1/config` 下发给页面，不写入磁盘、不写日志。
- 除 `/api/v1/config` 外，所有 `/api/*` 请求必须带 `X-WorkTodo-Token`，不匹配返回 401。
- 校验 `Host`：只接受 `127.0.0.1:<port>`、`localhost:<port>`、`[::1]:<port>`；其他返回 403，用于防御 DNS rebinding。
- 校验 `Origin`：状态变更请求若携带 `Origin`，必须等于上述同源地址之一；跨源预检直接拒绝，不返回 CORS 头。
- 静态资源只允许 `GET`/`HEAD`；拒绝 `..`、URL 编码穿越、空字节、符号链接与目录列表。
- 响应头：
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
- 请求超时 30 秒；连接数与并发不做额外限制，单用户本地场景由 Node 默认值兜底。
- HTTP 适配器遇到 401 时重新请求 `/api/v1/config` 并重试一次；服务器重启后已打开页面可自动恢复。

### 8.6 内联样式重构

严格 CSP 要求 P1 同步清理 Dashboard 中会进入 Web 页面的内联 `style` 属性：

- `src/dashboard/empty-state-art.js` 的 SVG 内联样式改为 CSS class。
- `src/dashboard/views/history-view.js` 的进度条高度/宽度改为 CSS 变量，通过 `element.style.setProperty()`（CSSOM，不受 CSP 限制）或 class 设置。
- 新增静态检查：`src/dashboard` 下渲染模板不得出现 `style="`；Web E2E 断言空状态插画正常显示，工作记录进度条在 P2 启用该视图后补断言。

## 9. Web 工作台

### 9.1 入口与装配

- `src/dashboard/index.js` 只做环境探测：
  - `globalThis.chrome?.runtime?.id` 存在：动态导入 `./main-extension.js`；
  - 否则：动态导入 `../web/main.js`。
- `src/dashboard/app.js` 承载共享 DOM 装配、路由、快速新增、Toast、对话框与视图初始化，接收依赖对象。
- `main-extension.js`：构造 IndexedDB 仓储、`chrome.storage` 设置仓储、完整服务，调用 `app.js`。
- `web/main.js`：先 `fetch('/api/v1/config')` 获取版本与 token，构造 HTTP 仓储与共享服务，调用 `app.js`。配置获取失败时显示可重试的错误页，不进入半初始化状态。

### 9.2 运行时接口

不在 Web 端伪造全局 `chrome`。`src/dashboard/` 通过显式 runtime 对象访问环境能力：

```js
runtime = {
  getVersion(): string,
  notifyTaskChanged(taskId): Promise<void>,
  onExternalChange(handler): void,
  capabilities: {
    referenceFiles: boolean,
    badges: boolean,
    resources: boolean,
    views: string[],              // 例如 ['today','inbox','all','completed','trash','settings']
    settingsSections: string[],   // 例如 ['categories','tags']
    welcome: boolean
  }
}
```

- 扩展实现：`chrome.runtime.getManifest()`、`chrome.runtime.sendMessage`、`chrome.runtime.onMessage`；`referenceFiles = true`，`badges = true`，`resources = true`，`welcome = true`，全部视图与设置可用。
- Web 实现：版本来自 `/api/v1/config`；`notifyTaskChanged` 与 `onExternalChange` 使用 `BroadcastChannel('worktodo')`；在 `visibilitychange` 与 `focus` 时触发一次外部变更回调；`referenceFiles = false`，`badges = false`，`resources = false`，`welcome = false`。
- `BackupService` 的 `appVersion` 改由 `runtime.getVersion()` 提供。

### 9.3 能力差异

- Web 端隐藏「引用本机路径」的资料模式，只提供 URL、文本片段、上传副本（资料视图在 P2 才开放，P1 隐藏入口）。
- Web 端不显示扩展徽标相关逻辑；通过 `capabilities.badges` 关闭导航角标计算，避免额外请求；扩展端保持不变。
- Web P1 隐藏「资料收集箱」入口与 `hasResources` 过滤；`getResourceCounts` 返回空 Map，避免对每个任务发一次 HTTP 请求。P2 增加批量计数命令，禁止逐任务 N+1。
- Web P1 按 `capabilities.views` 隐藏导航按钮（明天、本周、月历、资料收集箱、工作记录），并禁用对应快捷键；用户直接访问这些 hash 时回退到今日。设置页只保留分类与标签管理；隐藏备份导入导出、主题、欢迎页入口（`welcome` 能力为 `false`，避免链接到 404）。
- Web 端导入导出在 P2 通过服务器提供；P1 走 CLI。
- 同浏览器多标签通过 `BroadcastChannel` 刷新；CLI/MCP 的外部修改不做推送，页面在重新聚焦时重取当前视图。

### 9.4 一期视图范围

- 今日、收集箱、全部任务、已完成、回收站。
- 快速新增、任务编辑抽屉、完成/延期/取消/移入回收站的撤销路径。
- 设置页仅保留分类与标签管理。
- 周视图、月历、工作记录、资料收集箱、主题与完整设置、Web 端导入导出放到二期。

## 10. CLI

### 10.1 命令

| 命令 | 说明 |
| --- | --- |
| `worktodo add <title>` | 新建任务；`--date` 默认 `today`，`--date inbox` 进收集箱 |
| `worktodo list [today\|inbox\|week\|completed\|trash\|all]` | 列出任务，默认 `today`；`all` 表示全部未回收站任务，与 Dashboard「全部任务」一致 |
| `worktodo show <id>` | 查看任务详情 |
| `worktodo edit <id>` | 修改标题、描述、日期、时间、优先级、分类、标签、星标 |
| `worktodo start <id>` / `done <id> [--force]` / `cancel <id>` | 状态推进；`done` 复用 `RecurringService.complete`，处理重复实例与子任务级联 |
| `worktodo postpone <id> <date>` | 延期到指定日期 |
| `worktodo trash <id>` / `restore <id> [--force]` / `untrash <id>` | 回收站与恢复；`restore` 复用 `SubtaskService.restoreParent` |
| `worktodo search <text>` | 搜索 |
| `worktodo import <path\|dir> [--merge\|--replace]` | 导入扩展备份 JSON 或服务器目录备份；默认 `--merge`，目录备份要求 `--replace` |
| `worktodo export <file.json>` / `worktodo export --dir <dir>` | 导出扩展兼容 JSON 或服务器目录备份 |
| `worktodo serve` | 启动 Web 服务器 |
| `worktodo mcp` | 启动 stdio MCP server |
| `worktodo doctor` | 输出诊断信息 |

### 10.2 参数与输出

- 全局参数：`--data-dir`、`--json`、`--help`、`--version`。
- `--date` 支持 `today`、`tomorrow`、`YYYY-MM-DD`、`inbox`；`--time`、`--due-time` 使用 `HH:mm`。
- 任务 ID 支持完整 UUID 或 ≥4 位的唯一前缀；列表显示 8 位短 ID。前缀不唯一时列出候选并退出 2。
- 默认输出中文人类可读文本；`--json` 时成功结果写 stdout，错误写 stderr，均为单个 JSON 对象。
- 退出码：0 成功；2 用法或 ID 解析错误；3 校验/状态错误；4 revision 冲突；5 内部错误（含数据库忙、schema 过新、服务器正在运行）。
- 修改类命令先读取最新任务再提交 revision；可选 `--expect-revision <n>` 供脚本严格校验。冲突时退出 4 并提示重新读取。
- `import` 前检查 `server.lock`：存在存活服务器时拒绝导入，提示先停止服务器；不提供强制覆盖选项。
- `done` / `restore` 必须构造与 Dashboard 相同的 `RecurringService`、`SubtaskService`，不得直接调用 `TaskService.complete`。
- CLI 不显示或写入 token；CLI 不经过 HTTP。

### 10.3 目录导出安全

- 目录导出前校验每个资料 ID 只含安全字符（字母、数字、`-`、`_`，建议 UUID），文件名使用 ID，不使用标题；不满足时拒绝导出并提示。
- 写入前解析目标路径，确认最终路径位于 `blobs/` 目录内；拒绝 `..`、分隔符与非法字符。
- 先写临时目录，成功后原子重命名；失败清理临时目录。

## 11. MCP

### 11.1 传输与生命周期

- stdio + NDJSON（每行一条 JSON-RPC 2.0 消息），UTF-8，消息内不得含换行。
- 支持方法：`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。
- 支持的协议版本：`2025-06-18`、`2025-11-25`；`initialize` 时优先回显客户端版本，不支持则返回 `2025-06-18`。`2026-07-28` 及之后的版本把部分元数据移入 `_meta`，留待后续单独评估。
- 能力声明：`{ "tools": { "listChanged": false } }`；`serverInfo` 为 `{ name: "worktodo", version }`。
- stdout 只允许协议消息；所有日志写 stderr。启动时不输出任何内容。

### 11.2 工具清单

查询类：

- `list_today`：`{ date? }`
- `list_inbox`：`{}`
- `list_week`：`{ date? }`
- `list_completed`：`{ from?, to? }`
- `search_tasks`：`{ query }`
- `get_task`：`{ id }`
- `list_subtasks`：`{ parentId }`
- `list_categories`：`{}`；`list_tags`：`{}`
- `get_summary`：`{ period?: "week" | "month", date? }`；`period` 缺省为 `month`

写入类：

- `create_task`：`{ title, date?, startTime?, dueTime?, priority?, category?, tags?, description? }`
- `update_task`：`{ id, expectedRevision, title?, description?, date?, startTime?, dueTime?, priority?, category?, tags?, starred? }`
- `start_task` / `complete_task` / `cancel_task` / `trash_task` / `restore_task` / `untrash_task`：`{ id, expectedRevision?, force? }`
- `postpone_task`：`{ id, date, expectedRevision? }`
- `create_category`：`{ name }`；`create_tag`：`{ name }`

不提供：永久删除、整库替换导入、清空全部数据、导出备份。

### 11.3 语义约定

- `update_task` 必须携带 `expectedRevision`，避免 AI 静默覆盖用户编辑。
- 状态推进的 `expectedRevision` 可选；缺省时读取最新 revision 后提交，仍可能因并发写入返回冲突。
- `complete_task` 与 `restore_task` 复用 `RecurringService.complete` 与 `SubtaskService.restoreParent`，与 Dashboard 行为一致。`complete_task` 的 `force` 针对父任务的未完成子任务：父任务仍有未完成子任务时返回需要 `force` 的错误，AI 明确选择后才级联完成。`restore_task` 的 `force` 针对父任务的已完成子任务：父任务仍有已完成子任务时返回需要 `force` 的错误，AI 明确选择后才级联恢复。
- `create_task` 的 `date` 缺省为今天；`date: null` 或 `"inbox"` 表示收集箱。`category` 与 `tags` 按名称或 ID 解析，名称不存在时报错，不自动创建。
- 日期缺省为进程本地「今天」；工具结果中回显实际使用的日期。
- 冲突返回 `isError: true`，内容包含最新任务、最新 revision 与可重试说明。
- 成功结果同时提供 `content` 文本与 `structuredContent`，文本是简短中文摘要，结构化内容是完整任务或列表。
- JSON-RPC 错误码：未知方法 `-32601`，参数形状错误 `-32602`，解析错误 `-32700`，内部错误 `-32603`；工具执行失败使用 `isError: true`，不使用 JSON-RPC error。

### 11.4 注册

文档提供：

```bash
claude mcp add worktodo -- node /path/to/worktodo/mcp/main.js
```

也支持 `worktodo mcp` 作为稳定入口，便于未来更换内部实现。

## 12. 备份、导入与扩展互通

### 12.1 两种备份格式

1. **扩展兼容 JSON**（单个文件）：沿用 `schemaVersion: 2`，字段与现有 `BackupService` 一致；文件副本仅保留元数据，`blob: null`、`copyIncluded: false`。
2. **服务器目录备份**：目录内包含 `backup.json`（同上）与 `blobs/<resourceId>`；仅 `storageMode = "copy"` 的资料有对应文件。

导入规则：

- `worktodo import backup.json`：按扩展兼容 JSON 处理，不恢复文件副本，支持 `--merge` 与 `--replace`。
- `worktodo import <dir>`：读取目录内的 `backup.json` 与 `blobs/`，要求显式 `--replace`；P1 不为目录备份实现 merge，避免「元数据已合并、副本只合并一半」。
- Web 端导入由服务器进程内执行，不要求为导入停止服务器；服务器使用外层 `BEGIN IMMEDIATE` 事务完成导入，提交前其他进程的写入会等待或按重试策略返回忙碌错误。
- CLI/MCP 直接打开数据库的导入仍必须在服务器停止时执行。Web 导入期间请避免用 CLI/MCP 写同一数据目录；跨进程写入无法由服务器的 HTTP 串行队列协调。
- 服务器侧导入用外层 `withTransaction` 包裹任务、资料、设置与索引写入，保证崩溃原子性；扩展侧保持现有补偿回滚。
- 迁移路径：扩展「设置 → 导出备份」→ `worktodo import <file> --replace`。
- 导入过程复用 `BackupService.validateBackup` 与现有 merge/replace 逻辑；目录导入在验证后由服务器侧补充 Blob 并调用 `ResourceRepository.replaceAll`。
- 目录备份缺少某个副本文件时，不阻断导入；在结果中列出缺失资料并保持 `copyIncluded: false`。

### 12.2 导出与快照一致性

- 扩展兼容 JSON 继续由 `BackupService.createBackup()` 生成；扩展侧保持现状。
- 服务器导出的任务、资料元数据、设置与 `resource_blobs` 在同一个只读事务内读取，确保来自同一时刻；目录备份在同一事务内复制 `blobs/`。`backup()` 只用于迁移前的整库快照，不用于日常导出。
- 目录备份包含全部文件副本时，`resourceCopyWarnings` 必须为 0；`storageMode = "copy"` 但服务器上没有 Blob 的资料按缺失数计入 `resourceCopyWarnings`，导入侧再以 `missingBlobs` 列出具体资料。扩展兼容 JSON 仍按 `storageMode === 'copy'` 计数。
- `previewImport` 的冲突检测纳入资源（按 ID、revision、关联关系），不能只比较任务。
- 目录导出使用临时目录 + 原子重命名；资源 ID 必须匹配安全字符集（建议 UUID），解析后的路径必须位于 `blobs/` 内，文件名不得由用户标题派生。

### 12.3 明确的边界

- 导入后扩展与服务器各持一份数据，不自动同步；README 与设置页必须用平实文字说明。
- 扩展备份不包含文件副本，这是既有行为；服务器目录备份才提供完整恢复。
- 服务器 schema 版本与扩展 IndexedDB 版本相互独立，只有备份 JSON 是共享契约。

## 13. 版本与发布

- `manifest.json.version` 仍是扩展发布版本来源。
- `package.json.version` 是服务器/CLI/MCP 版本来源；两者必须一致，由 `verify:package` 校验。P1 开始时先把当前 `package.json` 的 `0.1.0` 对齐到 `manifest.json` 的版本，此后每次发布同步递增。
- P1 同步更新：
  - `.github/workflows/quality.yml` 的 `node-version` 从 20 改为 24；
  - `README.md` 中服务器/CLI/MCP 的 Node 版本说明；
  - `package.json` 的 `engines.node >= 24`、`bin.worktodo`；
  - `package-lock.json` 根版本。
- 发布物：
  - `dist/WorkTodo-v<version>.zip`：扩展，内容仍只有 `manifest.json` 与 `src/`。
  - `dist/WorkTodo-Server-v<version>.zip`：包含 `server/`、`cli/`、`mcp/`、共享 `src/`、`LICENSE`、`README.md` 与一个**最小化 `package.json`**（只保留 `name/version/type/bin/engines`，不含 `devDependencies`）；不含测试、`dist/`、`node_modules`。
- npm 脚本：
  - `npm run serve`
  - `npm run cli -- <args>`
  - `npm run mcp`
  - `npm run package:server`
  - `npm run verify:package:server`
- `verify:package:server` 使用与扩展包相同的 allowlist 思路，拒绝测试、`node_modules`、`dist/` 与含 `devDependencies` 的 `package.json`。
- 发布记录分别列出两个附件、版本号、测试结果与 tag。

## 14. 测试策略

### 14.1 仓储契约

P1 先修正 InMemory 替身，再把与实现无关的用例抽到 `tests/contract/`，提供 runner：

- IndexedDB fake（现有）
- InMemory（修正后的 `tests/helpers/fakes.js`）
- SQLite（临时文件）
- HTTP（进程内服务器 + HTTP 适配器）

IndexedDB 专属断言（索引读取、事务中止细节、DOMException 名称）保留在单独测试文件，不进入共享 runner。共享 runner 至少覆盖：CRUD、revision 冲突、唯一约束、排序与并列排序、空值、对象形状、搜索、模板与首实例原子性、分类迁移、标签删除、资料关联与 Blob 形状、导出/替换往返、`replaceAll` 覆盖语义、`create` 插入语义、两个回调方法经 HTTP 后的事件与 revision。

### 14.2 Node 侧测试

- SQLite：建库、迁移（含事务内重读版本）、schema 过新拒绝、迁移前 `backup()`、WAL、busy 重试、JSON `tagIds` 查询、旧模板导入、Blob 往返、`exportAll({includeBlobs:true})`、目录备份路径安全。
- HTTP：token、Origin、Host、路径穿越、请求体上限、错误映射、Blob 编码碰撞（`detail.__worktodoBlob`）、`undefined` 参数、401 重新获取配置、静态 MIME 与缓存头。
- CLI：每个命令的成功与失败路径、`--json`、退出码、ID 前缀歧义、服务器运行时拒绝导入、重复任务完成生成下一实例、父任务子任务 `--force`、目录导出路径安全。
- MCP：`initialize` 握手、版本回退、`tools/list`、`tools/call`、stdout 纯净、JSON-RPC 错误码、`create_task` 日期默认、冲突返回结构。

CLI 测试以进程内调用命令处理函数为主，保证覆盖率；另加少量 `spawnSync` 冒烟测试，验证 bin、shebang 与退出码。

### 14.3 Web E2E 与扩展 E2E

- 新增 `tests/e2e-web/` 与独立 Playwright 配置；**每个用例启动独立临时数据目录与独立端口**，服务器由 fixture 启停，不提供重置端点。
- 用例覆盖快速新增、安排日期、完成、撤销、分类/标签、聚焦刷新、全局计数（今日完成数/角标）、重复任务完成、父任务子任务确认。
- 扩展 E2E 与并发隔离组保持不变，继续使用 `npm run test:e2e:shared` 与 `npm run test:e2e:conflict`。
- P1 验收的并发冲突使用 `--expect-revision` 构造确定性冲突；另加一条两个 CLI 进程同时写同一任务的集成测试，断言一方退出 4、数据无损坏。

### 14.4 门禁

- `npm test` 串行执行：单元与契约测试 → 扩展 E2E → Web E2E。
- `check:syntax` 扩展到 `src/`、`server/`、`cli/`、`mcp/`。
- 现有覆盖率阈值（行 75%、分支 80%、函数 80%）不下调；新增代码必须被测试覆盖。
- 新增「扩展包不含 Node 专属代码」校验：`verify:package` 检查 zip 条目不包含 `server/`、`cli/`、`mcp/`，并搜索 `node:sqlite` 引用。
- 新增内联样式静态检查：`src/dashboard` 渲染模板不得出现 `style="`，防止严格 CSP 回归。

## 15. 分阶段实施与验收

### 15.1 P1 前置条件

在写业务代码前完成：

1. CI、README、`package.json`、`package-lock.json` 统一到 Node 24。
2. `package.json.version` 对齐 `manifest.json.version`。
3. 修正 InMemory 替身并补齐 `InMemoryResourceRepository`。
4. 抽出 `src/dashboard/app.js`，扩展与 Web 只注入依赖。
5. 重构 Dashboard 内联样式，保持严格 CSP。
6. 把搜索大小写归一化改为 `toLowerCase()`。
7. 在 UOS/ARM64 验证 Node 24 可用，或明确记录阻塞。

### 15.2 P1：垂直切片

范围：

- `src/data/contracts.js` 与契约测试 runner。
- SQLite 适配器、共享事务作用域、迁移、WAL、搜索、设置。
- HTTP 服务器、token/Origin/Host、静态资源、单端点、事件工厂。
- Web 运行时抽象与一期视图。
- CLI：`add`、`list`、`done`、`start`、`postpone`、`trash`、`show`、`import`、`export`、`serve`、`doctor`（其余命令在 P1 后补齐）。
- 扩展兼容 JSON 导入；导入前停止服务器。

验收：

1. `npm test` 全绿。
2. `worktodo serve` 后能在 Web 完成「快速新增 → 安排日期 → 完成」闭环。
3. CLI `add/list/done` 与 Web 读写同一数据；`done` 对重复任务生成下一实例，对父任务执行子任务确认。
4. 扩展备份 `--replace` 导入后任务、分类、标签、事件、模板数量与源一致；旧版 v2 模板（仅 `id/title/active/updatedAt`）可导入。
5. 服务器关闭时 CLI 仍可读写；服务器运行时 CLI 导入被拒绝并给出明确提示。
6. 两个进程并发写同一任务时，一方收到可识别的 revision 冲突（退出码 4），数据无损坏。
7. Web 删除分类/标签后，任务归属与事件与扩展一致（覆盖两个回调方法的 HTTP 例外）。
8. 扩展 zip 不含 `server/`、`cli/`、`mcp/` 与 `node:sqlite` 引用。
9. 严格 CSP 下空状态插画正常显示，页面无 CSP 违规；工作记录进度条在 P2 启用该视图后补验。

### 15.3 P2：Web 完整视图与资料

- 周视图、月历、工作记录、资料收集箱、主题与完整设置。
- 资料上传副本、Web 端导入导出、目录备份。
- 批量资源计数命令，消除 N+1。
- 页面聚焦刷新与 `BroadcastChannel` 全链路测试。
- 清理剩余内联样式与 Web 端设置页能力裁剪。

### 15.4 P3：MCP

- stdio JSON-RPC、`initialize` + `tools/*`。
- 工具清单、revision 语义、重复/子任务完成、冲突返回、stdout 纯净测试。
- `worktodo mcp` 与客户端注册文档。

### 15.5 P4：发布与治理

- 服务器包打包与校验脚本、最小化 `package.json`。
- AGENTS.md、README、CONTEXT.md、ADR-0002。
- 两个发布物、版本同步、GitHub Release。

## 16. 文档与治理

- `AGENTS.md`：
  - 把「产品运行时不依赖服务器、网络、Node.js、npm」限定为**扩展**。
  - 新增服务器/CLI/MCP 规则：Node 24+、零第三方运行依赖、数据目录、安全边界、发布物。
  - 新增测试分组、导入停机要求、发布流程说明。
- `README.md`：增加服务器与 CLI 快速开始、数据目录、导入扩展备份、MCP 注册、Node 24 与 UOS/ARM64 说明。
- `CONTEXT.md`：补充运行时与数据边界说明，不改变领域词汇。
- 新增 `docs/adr/0002-multi-runtime-architecture.md`，记录本次架构决策与被否决的方案。
- 发布记录继续维护在 `docs/releases.md`，两个附件分别记录。

## 17. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| `node:sqlite` 仍标记 experimental | API 变化或行为差异 | 固定 Node 24 LTS；数据库访问集中在 `server/storage/sqlite/`；契约测试覆盖 |
| UOS/ARM64 无法安装 Node 24 | 服务器/CLI/MCP 不可用 | P1 前置验证；记录 glibc 要求；必要时提供替代安装说明 |
| 手写 HTTP 服务的安全漏洞 | 本地数据被网页读取或改写 | 只绑回环、token + Origin + Host、静态白名单、体积限制、安全专项测试 |
| Dashboard 复用隐藏耦合 | Web 端运行时错误 | 抽出 `app.js`；runtime 能力位；Web E2E；P1 只覆盖核心视图 |
| 多进程写入竞争 | 数据损坏或用户困惑 | WAL + busy_timeout + 有界重试；revision 冲突明确返回；导入要求停服务器；并发测试 |
| 两套数据（扩展与服务器）分叉 | 用户以为已同步 | UI/README 明确手工导入边界；不做隐式同步 |
| 导入覆盖并发编辑 | 数据丢失 | 导入前检查 `server.lock`；服务器运行时拒绝；外层事务保证崩溃原子性 |
| JSON 文档列与物化列漂移 | 查询结果与对象不一致 | 只由适配器写入；`doctor` 做一致性检查；契约测试覆盖 |
| 备份丢附件 | 服务器恢复不完整 | 服务器目录备份包含 `blobs/`；JSON 导出明确提示 |
| 服务器包与扩展包版本漂移 | 发布混乱 | `package.json` 与 `manifest.json` 版本同步校验；服务器包使用最小化 `package.json` |
| 严格 CSP 阻断内联样式 | 空状态/进度条失效 | P1 重构内联样式；静态检查 + Web E2E 断言 |
| 大 Blob 阻塞事件循环 | 请求延迟 | 单文件 20MB 上限；长事务只出现在导入/导出/迁移；后续可改流式 |

## 18. 决策记录

| 编号 | 决策 |
| --- | --- |
| D1 | 服务器侧以 SQLite 文件为唯一数据源；扩展 IndexedDB 为独立离线副本 |
| D2 | 服务器/CLI/MCP 要求 Node 24+，零第三方运行依赖 |
| D3 | Web 提供完整工作台，复用现有 Dashboard 视图 |
| D4 | CLI 与 MCP 进程内直连 SQLite，不强依赖服务器常驻 |
| D5 | AI 入口为 MCP 工具；HTTP 是 Web 内部传输层，不承诺对外稳定 |
| D6 | 扩展与服务器通过备份 JSON 手工互通，不做实时同步 |
| D7 | 采用仓储端口 + 四种适配器（IndexedDB、InMemory、SQLite、HTTP） |
| D8 | 服务端代码放顶层 `server/`、`cli/`、`mcp/`，不进入扩展包 |
| D9 | SQLite 采用 JSON 文档列 + 物化索引列，保证对象形状与旧数据兼容 |
| D10 | 搜索复刻 gram 索引，不使用 FTS5；大小写归一化改用 `toLowerCase()` |
| D11 | 迁移使用独立 `migration.lock` + 每步事务内重读 `user_version` + `backup()` 快照 |
| D12 | 文件副本存 `resource_blobs` BLOB，上限 20MB |
| D13 | 服务器备份为目录格式；服务器导入使用共享事务作用域，且必须停止服务器 |
| D14 | HTTP 单端点 `POST /api/v1/data`，错误码映射到 400/409/500 |
| D15 | P1 只允许回环监听；token 启动时随机生成，不提供命令行 token 参数 |
| D16 | 静态资源白名单 + 严格 CSP；P1 重构内联样式 |
| D17 | Dashboard 通过 `app.js` 共享装配 + 显式 runtime 能力位适配扩展/Web |
| D18 | 一期 Web 视图限定核心闭环；周/月/工作记录/资料延后 |
| D19 | CLI 使用完整 UUID 或 ≥4 位唯一前缀；退出码 0/2/3/4/5；完成/恢复复用重复与子任务服务 |
| D20 | MCP 使用 stdio NDJSON；`update_task` 必须带 revision；不暴露破坏性操作 |
| D21 | 默认端口 4317；数据目录用平台用户数据目录；无配置文件 |
| D22 | 服务器单实例锁；CLI/MCP 允许并发，写入有界重试；导入/迁移要求无存活服务器 |
| D23 | 两个发布包，版本号同源，由打包校验强制；服务器包使用最小化 `package.json` |
| D24 | 契约测试跑四种实现；Web E2E 使用每用例独立临时目录与端口 |
| D25 | P1 验收以 9 条标准为准 |
| D26 | 两个带 `createEvent` 回调的方法走 HTTP 例外命令，由服务器生成事件 |
| D27 | Blob 只对已知字段编解码，避免与用户 JSON 数据碰撞 |
| D28 | 导入/导出在服务器侧使用共享事务作用域；导入前必须停止服务器 |
| D29 | InMemory 替身先修正到契约一致，再进入共享 runner |
| D30 | P1 前置条件包含 CI/README/版本对齐与 UOS/ARM64 Node 24 验证 |
