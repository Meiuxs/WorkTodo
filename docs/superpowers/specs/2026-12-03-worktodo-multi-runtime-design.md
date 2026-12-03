# WorkTodo 多运行时架构设计：扩展 / Web / CLI / MCP

- 日期：2026-12-03
- 状态：待审阅
- 关联文档：`AGENTS.md`、`CONTEXT.md`、`docs/adr/0002-multi-runtime-architecture.md`
- 适用版本：WorkTodo v1.10.0 之后的多运行时版本

## 1. 背景

WorkTodo 目前是一个 Manifest V3 浏览器扩展：界面在 Popup 与 Dashboard，数据在 IndexedDB，设置与轻量元数据在 `chrome.storage.local`。领域层与应用服务层已经相对独立，仓储层通过构造函数注入，测试中存在完整的内存仓储实现与仓储契约测试。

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

### 2.3 约束与假设

- 单用户使用，服务器默认只绑定 `127.0.0.1`。
- 服务器、CLI、MCP 的运行环境为 Node.js 24 LTS 或更高版本，零第三方运行依赖。
- 扩展继续面向 Chromium 110+，`manifest.json` 权限保持 `["storage"]`。
- 所有进程使用同一台机器的本地时区解释「今天」；跨时区场景必须显式传日期。
- 扩展的 IndexedDB（数据库版本 4）与服务器的 SQLite（schema 版本 1）是两套独立存储，互不自动同步。

## 3. 核心原则

1. **SQLite 文件是服务器侧唯一数据源。** Web、CLI、MCP 共享同一个数据库文件和同一套仓储契约。
2. **HTTP 不是唯一业务入口。** HTTP 是 Web 工作台的内部传输层，不承诺对外稳定；对外的语义契约由 MCP 工具承担。
3. **业务规则只有一份。** `src/domain/` 与 `src/services/` 被四种运行时复用；差异只存在于仓储实现与运行时适配。
4. **扩展是独立离线副本。** 扩展不依赖服务器；两端通过备份 JSON 手工迁移，界面必须明确说明这一点。
5. **默认安全。** 只监听回环地址、默认要求 token、严格校验来源与 Host、静态资源白名单、请求体限额。

## 4. 架构总览

```
┌──────────────────────────────────────────────────────────────┐
│                        共享核心（src/）                        │
│  domain/          纯领域：任务、日期、资料、重复模板、错误        │
│  services/        应用服务：任务、查询、统计、总结、备份、标签    │
│  data/            仓储端口契约 + IndexedDB 适配器（扩展）        │
│  dashboard/       视图与控制器（扩展、Web 共用）                 │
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
  data/contracts.js           仓储端口的 JSDoc 契约、能力常量、错误序列化约定
  dashboard/                  视图、控制器、样式入口
  dashboard/index.js          运行时探测与动态入口选择
  dashboard/main-extension.js 原扩展装配（从 index.js 拆出）
  web/                        Web 端装配：HTTP 仓储、运行时垫片、main.js
  popup/ background/ welcome/ 扩展专属，Web 不加载

server/                       新增，不进入扩展包
  storage/sqlite/             SQLite 仓储适配器、schema、迁移、连接管理
  http/                       路由、静态资源、安全校验、错误映射
  app.js                      组装 services + SQLite + HTTP
  main.js                     serve 入口

cli/                          新增，不进入扩展包
  main.js                     参数解析、命令实现、输出与退出码
  commands/                   按命令拆分，避免单个文件过大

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
- `src/web/` 属于浏览器代码，会进入扩展包但不会被扩展加载；它负责 Web 端装配，放在 `src/` 下是为了让静态资源相对路径与现有视图导入保持一致。
- `dashboard/index.js` 只做环境探测，通过动态 `import()` 选择 `main-extension.js` 或 `../web/main.js`，避免 Web 端加载 IndexedDB 模块。

## 6. 仓储端口

### 6.1 端口范围

端口由现有仓储类的公开方法定义，共 49 个方法：

| 端口 | 方法数 | 关键语义 |
| --- | --- | --- |
| `TaskRepository` | 24 | 任务、分类、事件的原子写入；`revision` 乐观并发；搜索索引 |
| `TagRepository` | 5 | 标签唯一名称；删除标签时批量移除任务的 `tagIds` 并递增 revision |
| `RecurringTemplateRepository` | 5 | 模板与首个实例同事务创建 |
| `ResourceRepository` | 11 | 资料、任务关联、文件副本 Blob |
| `SettingsRepository` | 4 | 设置与元数据的键值存取 |

`data/contracts.js` 不引入运行时逻辑，只集中描述：

- 每个方法的入参、返回值、可空性与抛错类型；
- 必须保持的排序规则；
- 必须映射为 `ConstraintError` 的底层错误；
- 返回对象必须是独立快照（避免调用方修改影响存储）。

### 6.2 行为契约

所有适配器必须满足：

1. **排序**：对象仓库读取按主键升序；索引读取按索引键升序、相同键按主键升序。各查询的具体排序见 7.3。
2. **唯一约束**：`tasks.occurrenceKey` 唯一但允许多个 `NULL`；`tags.name` 唯一。重复插入必须抛出 `name === 'ConstraintError'` 的错误，供 `createIfOccurrenceAbsent` 捕获。
3. **事务原子性**：任务与事件、搜索索引、分类迁移、永久删除、模板与首实例必须在单个事务内完成；任一步失败整体回滚。
4. **乐观并发**：`TaskRepository.update`、`TaskRepository.permanentlyDelete`、`TaskRepository.deleteCreated`、`ResourceRepository.update` 必须校验 `expectedRevision`，不匹配时抛出 `ConflictError`，不得静默覆盖。
5. **快照隔离**：返回值必须深拷贝，调用方修改不得影响后续读取。
6. **空值语义**：`get` 类方法在记录不存在时返回 `undefined`，不得抛错。

### 6.3 四种实现

| 实现 | 使用方 | 说明 |
| --- | --- | --- |
| IndexedDB 适配器 | 扩展 | 保持现有 `src/data/*.js` 行为 |
| InMemory 适配器 | 单元测试 | 现有 `tests/helpers/fakes.js` |
| SQLite 适配器 | 服务器、CLI、MCP | 新增，唯一写入磁盘的实现 |
| HTTP 适配器 | Web 工作台 | 浏览器侧，方法调用转 JSON 请求 |

四种实现共用同一套契约测试 runner。

## 7. SQLite 设计

### 7.1 文件、目录与 PRAGMA

- 数据目录：
  - Windows：`%LOCALAPPDATA%\WorkTodo`
  - Linux/UOS：`${XDG_DATA_HOME:-~/.local/share}/worktodo`
  - macOS：`~/Library/Application Support/WorkTodo`
- 目录内容：`worktodo.db`、`worktodo.db-wal`、`worktodo.db-shm`、`backups/`、`server.lock`。
- 目录权限尽量设为 `0700`，数据库文件 `0600`；Windows 上忽略权限位。
- 连接初始化顺序：
  ```sql
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 3000;
  PRAGMA synchronous = NORMAL;
  PRAGMA foreign_keys = OFF;
  ```
- 不启用外键：备份导入可能不保证插入顺序；关联完整性由仓储逻辑与契约测试保证。`doctor` 提供一致性检查。
- 优先级：`--data-dir` > `WORKTODO_DATA_DIR` > 平台默认目录。第一期不引入配置文件。

### 7.2 Schema（`PRAGMA user_version = 1`）

```sql
CREATE TABLE tasks (
  id                 TEXT PRIMARY KEY,
  title              TEXT NOT NULL,
  description        TEXT NOT NULL DEFAULT '',
  starred            INTEGER NOT NULL DEFAULT 0,
  priority           TEXT NOT NULL DEFAULT 'none',
  categoryId         TEXT,
  parentId           TEXT,
  tagIds             TEXT NOT NULL DEFAULT '[]',   -- JSON 数组
  seriesId           TEXT,
  occurrenceKey      TEXT UNIQUE,                  -- 多个 NULL 合法
  scheduledDate      TEXT,
  firstScheduledDate TEXT,
  startTime          TEXT,
  dueTime            TEXT,
  lifecycle          TEXT NOT NULL,
  revision           INTEGER NOT NULL,
  createdAt          TEXT NOT NULL,
  updatedAt          TEXT NOT NULL,
  completedAt        TEXT,
  cancelledAt        TEXT,
  trashedAt          TEXT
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
  id TEXT PRIMARY KEY, name TEXT NOT NULL,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);

CREATE TABLE events (
  id TEXT PRIMARY KEY, taskId TEXT NOT NULL, type TEXT NOT NULL,
  occurredAt TEXT NOT NULL, detail TEXT
);
CREATE INDEX idx_events_taskId      ON events(taskId);
CREATE INDEX idx_events_occurredAt  ON events(occurredAt);

CREATE TABLE tags (
  id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL
);

CREATE TABLE recurring_templates (
  id TEXT PRIMARY KEY,
  active INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL,
  categoryId TEXT,
  tagIds TEXT NOT NULL DEFAULT '[]',
  startTime TEXT,
  dueTime TEXT,
  scheduledDate TEXT NOT NULL,
  recurrence TEXT NOT NULL,          -- JSON
  sourceTaskId TEXT,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
CREATE INDEX idx_templates_active ON recurring_templates(active);

CREATE TABLE resources (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, title TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', url TEXT, fileName TEXT,
  mimeType TEXT, size INTEGER, lastModified INTEGER,
  storageMode TEXT, content TEXT,
  createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, revision INTEGER NOT NULL
);
CREATE INDEX idx_resources_type        ON resources(type);
CREATE INDEX idx_resources_updatedAt   ON resources(updatedAt);
CREATE INDEX idx_resources_storageMode ON resources(storageMode);

CREATE TABLE resource_blobs (
  id TEXT PRIMARY KEY,
  blob BLOB NOT NULL
);

CREATE TABLE task_resources (
  taskId TEXT NOT NULL, resourceId TEXT NOT NULL,
  position INTEGER NOT NULL, createdAt TEXT NOT NULL,
  PRIMARY KEY (taskId, resourceId)
);
CREATE INDEX idx_task_resources_taskId     ON task_resources(taskId);
CREATE INDEX idx_task_resources_resourceId ON task_resources(resourceId);

CREATE TABLE search_grams (
  gram TEXT NOT NULL, task_id TEXT NOT NULL,
  PRIMARY KEY (gram, task_id)
) WITHOUT ROWID;
CREATE INDEX idx_search_grams_task ON search_grams(task_id);

CREATE TABLE app_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL                -- JSON
);
```

布尔字段（`starred`、`active`）以 `0/1` 存储，读取时还原为 `boolean`；`tagIds`、`recurrence`、`detail` 以 JSON 文本存储，写入前序列化、读取后解析。

`tagIds` 保持 JSON 文本，不建 `task_tags` 关联表。删除标签时使用 JSON1 查询：

```sql
SELECT * FROM tasks
WHERE EXISTS (SELECT 1 FROM json_each(tasks.tagIds) WHERE json_each.value = ?)
ORDER BY id ASC;
```

已实测 Node 24 的 `node:sqlite` 支持 JSON1 与 FTS5；搜索仍按 7.5 复刻 gram 索引，不依赖 FTS5。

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
| `ResourceRepository.list` | 全量读取后在内存过滤，按 `updatedAt DESC` 排序 |
| `listForTask` / `listTaskIds` | 按 `position ASC` |
| `search` | 候选任务按 id 升序，再走子串校验 |

### 7.4 事务边界

| 操作 | 写入内容 |
| --- | --- |
| `create` | task、event、`search_grams` |
| `update` | 校验 revision、更新 task、event、重建 `search_grams` |
| `permanentlyDelete` | 校验 revision 与回收站状态、删子任务检查、events、task_resources、`search_grams`、task |
| `deleteCreated` | 校验 revision 与 todo 状态、events、`search_grams`、task |
| `deleteCategoryAndMoveTasks` | 批量更新任务分类与 revision、写事件、重建索引、删分类 |
| `createWithTask` | 模板、任务、事件、`search_grams` |
| `deleteAndDetach`（标签） | 批量更新任务 `tagIds` 与 revision、写事件、重建索引、删标签 |
| `TaskRepository.replaceAll` | 清空 tasks/categories/events/tags/recurring_templates/search_grams 后重建 |
| `ResourceRepository.replaceAll` | 清空 resources/task_resources/resource_blobs 后重建 |

写事务统一使用 `BEGIN IMMEDIATE`，在事务内读取并校验 revision，避免读后写竞争。事务失败统一回滚并把底层错误映射为端口错误。

### 7.5 搜索

- 复用 `src/data/search-index.js` 的 `createSearchIndexRecord`、`querySearchGrams`、`normalizeSearchText`。
- 写入时把 `grams` 展开为 `search_grams` 行；删除或更新任务时先删后写。
- 查询时对每个 gram 取 `task_id` 集合求交集；候选按 id 升序读取任务；再用 `normalizeSearchText(title, description).includes(query)` 做最终过滤，并排除回收站任务。
- 空查询等价于返回全部未回收站任务，按 id 升序。
- 该实现保证与扩展的搜索结果顺序和内容一致。

### 7.6 文件副本

- `storageMode = 'copy'` 的资料，Blob 存入 `resource_blobs`，与元数据同事务写入；读取 `get(id, {includeBlob:true})` 时按资料的 `mimeType` 把 `Uint8Array` 还原为 `Blob`。
- 单文件上限沿用 20MB；`resource_blobs` 不参与 `exportAll({includeBlobs:false})`。
- Web 端只允许上传副本；扩展继续支持引用模式。引用模式的资料导入服务器后仅保留元数据，无法打开本地路径。

### 7.7 设置与元数据

- 键 `settings`、`metadata` 存于 `app_state`，值为 JSON。
- 禁止把任务数组写入设置；沿用 `SettingsRepository` 现有的 `assertNoTaskArray` 保护。
- 备份导入/导出时间等元数据继续由 `BackupService` 写入。

### 7.8 迁移与版本门禁

- 代码内维护 `SERVER_SCHEMA_VERSION = 1` 与迁移函数数组。
- 打开数据库时：
  1. 读取 `PRAGMA user_version`；
  2. 若为 0，在 `BEGIN IMMEDIATE` 内建表并设为 1；
  3. 若小于代码版本，先用 `node:sqlite` 的 `backup()` 生成一致性快照到 `backups/pre-migration-v<from>-<timestamp>.db`（WAL 模式下不能直接复制 `.db` 文件），再逐版本迁移；
  4. 若大于代码版本，拒绝打开，报「数据库由更高版本的 WorkTodo 创建，请升级后再试」。
- 迁移在 `BEGIN IMMEDIATE` 内完成，多个进程同时启动时由 SQLite 写锁串行化。
- 升级服务器代码前应先停止正在运行的服务器；旧进程只在启动时读取 schema 版本，不会热感知新 schema。
- `worktodo doctor` 输出当前 schema 版本与迁移状态。

### 7.9 并发与重试

- WAL 模式允许一写多读；写写由 SQLite 串行化。
- 写入遇到 `SQLITE_BUSY`：先依赖 `busy_timeout=3000`；仍失败时最多重试 3 次，间隔 50ms、150ms、350ms，带小幅随机抖动。
- 重试耗尽后返回内部错误，退出码 5，提示「另一进程正在写入，请稍后重试」。
- 服务器启动时在数据目录创建 `server.lock`，内容为 PID、启动时间、数据目录；已有存活服务器则拒绝启动；PID 不存在时视为陈旧锁并回收。
- 端口占用与数据目录锁分别报错，不复用同一条错误信息。
- 同一 SQLite 连接是同步 API，会阻塞事件循环；单用户本地场景接受这一限制，长事务只发生在导入和迁移。

## 8. HTTP 服务

### 8.1 启动

- 命令：`worktodo serve [--port 4317] [--host 127.0.0.1] [--allowed-host <host>]... [--open] [--token <token>] [--data-dir <path>]`。
- 默认端口 `4317`，避开 README 预览使用的 `4173`；`--port 0` 选择临时端口。
- 启动后向 stdout 输出一行机器可读地址：`WORKTODO_LISTENING http://127.0.0.1:<port>/`，供测试与脚本解析；其余日志写 stderr。
- 默认不自动打开浏览器；`--open` 才调用系统默认浏览器。
- 非回环地址必须同时提供 token（`--token` 或 `WORKTODO_TOKEN`）和至少一个 `--allowed-host`，否则拒绝启动。token 不写入磁盘与日志。
- 不输出请求体、任务标题或资料内容；`--verbose` 只记录方法名与耗时。

### 8.2 端点

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/` | 302 跳转到 `/dashboard/` |
| GET | `/dashboard/` | 返回 `src/dashboard/index.html` |
| GET | `/api/v1/config` | 返回 `{version, token, mode:"web"}`；同源、无 CORS 头、`Cache-Control: no-store` |
| POST | `/api/v1/data` | 仓储指令端点 |
| GET | `/dashboard/*`、`/domain/*`、`/services/*`、`/shared/*`、`/styles/*`、`/data/*`、`/web/*` | 白名单静态资源 |

静态路径以 `src/` 为根：`/dashboard/index.html` 对应 `src/dashboard/index.html`，`/dashboard/` 返回其中的 `index.html`；`index.js` 内的相对导入因此能正确解析为 `/domain/*`、`/services/*` 等白名单路径。`/popup/*`、`/background/*`、`/welcome/*` 一律返回 404。

`/api/v1/data` 请求：

```json
{
  "repo": "tasks",
  "method": "create",
  "args": [{ "id": "...", "title": "..." }, { "id": "...", "taskId": "..." }]
}
```

- `repo` 允许值：`tasks`、`tags`、`templates`、`resources`、`settings`。
- `method` 必须在每个 repo 的公开方法白名单内；未知方法返回 400。
- 成功：`{"ok": true, "result": ...}`；`undefined` 序列化为 `null`。
- 失败：`{"ok": false, "error": {"name": "...", "code": "...", "message": "...", "taskId": "..."}}`。

### 8.3 错误映射

| 端口错误 | `code` | HTTP 状态 |
| --- | --- | --- |
| `ValidationError` | `VALIDATION` | 400 |
| `TransitionError` | `TRANSITION` | 400 |
| `ConflictError` | `CONFLICT` | 409 |
| `ConstraintError`（映射后） | `CONSTRAINT` | 409 |
| 未知错误 | `INTERNAL` | 500 |

浏览器侧 HTTP 适配器根据 `name` 重建 `ValidationError`、`TransitionError`、`ConflictError`，保证现有视图的错误处理分支不需要改。`get` 类方法的 `null` 在适配器内转回 `undefined`；可空方法清单写在 `src/web/http-repositories.js`。

### 8.4 Blob 编码

- 请求体中的 Blob 使用递归标记编码：`{"__type":"Blob","mimeType":"...","base64":"..."}`。
- 服务器解码为 Node 24 的全局 `Blob`，使领域层的 `instanceof Blob` 校验继续生效；SQLite 适配器再转为 `Uint8Array` 存入 BLOB。
- 单文件上限 20MB；含 Blob 的请求体上限 32MB（base64 膨胀后）。无 Blob 的 JSON 请求体上限 1MB。
- 超限返回 413，并在错误信息中说明上限。

### 8.5 安全模型

- 默认只绑定 `127.0.0.1`；支持 `localhost` 与 `[::1]`。
- 启动时生成 32 字节随机 token（`--token` 或 `WORKTODO_TOKEN` 可覆盖），仅通过同源 `/api/v1/config` 下发给页面，不写入磁盘、不写日志。
- 除 `/api/v1/config` 外，所有 `/api/*` 请求必须带 `X-WorkTodo-Token`，不匹配返回 401。
- 校验 `Host`：回环监听只接受 `127.0.0.1:<port>`、`localhost:<port>`、`[::1]:<port>`；非回环监听只接受 `--allowed-host` 列出的 `host:port`。其他返回 403，用于防御 DNS rebinding。
- 校验 `Origin`：状态变更请求若携带 `Origin`，必须等于 `http://<允许的 host>:<port>` 之一；跨源预检直接拒绝，不返回 CORS 头。
- 静态资源只允许 `GET`/`HEAD`；拒绝 `..`、URL 编码穿越、空字节、符号链接与目录列表。
- 响应头：
  - `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
  - `X-Content-Type-Options: nosniff`
  - `Referrer-Policy: no-referrer`
- 请求超时 30 秒；连接数与并发不做额外限制，单用户本地场景由 Node 默认值兜底。

## 9. Web 工作台

### 9.1 入口与运行时

- `src/dashboard/index.js` 只做环境探测：
  - 存在 `chrome.runtime.id`：动态导入 `./main-extension.js`；
  - 否则：动态导入 `../web/main.js`。
- `src/web/main.js` 先 `fetch('/api/v1/config')` 获取版本与 token，再构造 HTTP 仓储与共享服务，最后调用现有视图初始化逻辑。配置获取失败时显示可重试的错误页，不进入半初始化状态。

### 9.2 运行时接口

不在 Web 端伪造全局 `chrome`。`src/dashboard/` 通过显式 runtime 对象访问环境能力：

```js
runtime = {
  getVersion(): string,
  notifyTaskChanged(taskId): Promise<void>,
  onExternalChange(handler): void,
  capabilities: { referenceFiles: boolean, badges: boolean }
}
```

- 扩展实现：`chrome.runtime.getManifest()`、`chrome.runtime.sendMessage`、`chrome.runtime.onMessage`；`referenceFiles = true`，`badges = true`。
- Web 实现：版本来自 `/api/v1/config`；`notifyTaskChanged` 与 `onExternalChange` 使用 `BroadcastChannel('worktodo')`；在 `visibilitychange` 与 `focus` 时触发一次外部变更回调；`referenceFiles = false`，`badges = false`。
- `BackupService` 的 `appVersion` 改由 `runtime.getVersion()` 提供。

### 9.3 能力差异

- Web 端隐藏「引用本机路径」的资料模式，只提供 URL、文本片段、上传副本，并给出简短说明。
- Web 端不显示扩展徽标相关逻辑；`nav-badges` 仍在页面内计算。
- Web 端导入导出第一期走 CLI；二期在设置页提供 JSON 导入导出，并提示文件副本不随 JSON 传输。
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
| `worktodo list [today\|inbox\|week\|completed\|trash\|all]` | 列出任务，默认 `today` |
| `worktodo show <id>` | 查看任务详情 |
| `worktodo edit <id>` | 修改标题、描述、日期、时间、优先级、分类、标签、星标 |
| `worktodo start <id>` / `done <id>` / `cancel <id>` | 状态推进 |
| `worktodo postpone <id> <date>` | 延期到指定日期 |
| `worktodo trash <id>` / `restore <id>` / `untrash <id>` | 回收站与恢复 |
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
- 退出码：0 成功；2 用法或 ID 解析错误；3 校验/状态错误；4 revision 冲突；5 内部错误（含数据库忙、schema 过新）。
- 修改类命令先读取最新任务再提交 revision；可选 `--expect-revision <n>` 供脚本严格校验。冲突时退出 4 并提示重新读取。
- CLI 不显示或写入 token；CLI 不经过 HTTP。

## 11. MCP

### 11.1 传输与生命周期

- stdio + NDJSON（每行一条 JSON-RPC 2.0 消息），UTF-8，消息内不得含换行。
- 支持方法：`initialize`、`notifications/initialized`、`ping`、`tools/list`、`tools/call`。
- 支持的协议版本：`2025-06-18`、`2025-11-25`；`initialize` 时优先回显客户端版本，不支持则返回 `2025-06-18`。`2026-07-28` 及之后的版本把部分元数据移入 `_meta`，留待后续单独评估，不在本期实现。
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
- `get_summary`：`{ period: "week" | "month", date? }`

写入类：

- `create_task`：`{ title, date?, startTime?, dueTime?, priority?, category?, tags?, description? }`
- `update_task`：`{ id, expectedRevision, title?, description?, date?, startTime?, dueTime?, priority?, category?, tags?, starred? }`
- `start_task` / `complete_task` / `cancel_task` / `trash_task` / `restore_task` / `untrash_task`：`{ id, expectedRevision? }`
- `postpone_task`：`{ id, date, expectedRevision? }`
- `create_category`：`{ name }`；`create_tag`：`{ name }`

不提供：永久删除、整库替换导入、清空全部数据、导出备份。

### 11.3 语义约定

- `update_task` 必须携带 `expectedRevision`，避免 AI 静默覆盖用户编辑。
- 状态推进的 `expectedRevision` 可选；缺省时读取最新 revision 后提交，仍可能因并发写入返回冲突。
- `category` 与 `tags` 接受名称或 ID；名称匹配多条时返回歧义错误并列出候选 ID。
- 日期缺省为进程本地「今天」；工具结果中回显实际使用的日期。
- 冲突返回 `isError: true`，内容包含最新任务、最新 revision 与可重试说明。
- 成功结果同时提供 `content` 文本与 `structuredContent`，文本是简短中文摘要，结构化内容是完整任务或列表。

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
- `worktodo import <dir>`：读取目录内的 `backup.json` 与 `blobs/`，要求显式 `--replace`；第一期不为目录备份实现 merge，避免出现「元数据已合并、副本只合并一半」的中间状态。
- 目录备份由 `ResourceRepository.exportAll({includeBlobs:true})` 生成，目录内包含 `backup.json` 与 `blobs/<resourceId>`；仅 `storageMode = "copy"` 的资料有对应文件，并同样写入 `lastExportedAt`。数据库快照使用 `backup()` 或只读事务生成，避免复制到写入中的中间状态。
- 迁移路径：扩展「设置 → 导出备份」→ `worktodo import <file> --replace`。
- 导入过程复用 `BackupService.validateBackup` 与现有 merge/replace 逻辑；目录导入在验证后由服务器侧补充 Blob 并调用 `ResourceRepository.replaceAll`，保证与扩展的字段校验一致。
- 导入在单事务内完成；服务器运行中允许导入，WAL 保证读取不被阻塞，Web 页面在重新聚焦后刷新。
- 目录备份缺少某个副本文件时，不阻断导入；在结果中列出缺失资料并保持 `copyIncluded: false`。

### 12.2 明确的边界

- 导入后扩展与服务器各持一份数据，不自动同步；README 与设置页必须用平实文字说明。
- 扩展备份不包含文件副本，这是既有行为；服务器目录备份才提供完整恢复。
- 服务器 schema 版本与扩展 IndexedDB 版本相互独立，只有备份 JSON 是共享契约。

## 13. 版本与发布

- `manifest.json.version` 仍是扩展发布版本来源。
- `package.json.version` 是服务器/CLI/MCP 版本来源；两者必须一致，由 `verify:package` 校验。P1 开始时先把当前 `package.json` 的 `0.1.0` 对齐到 `manifest.json` 的版本，此后每次发布同步递增。
- 发布物：
  - `dist/WorkTodo-v<version>.zip`：扩展，内容仍只有 `manifest.json` 与 `src/`。
  - `dist/WorkTodo-Server-v<version>.zip`：包含 `server/`、`cli/`、`mcp/`、共享 `src/`、`package.json`、`LICENSE`、`README.md`；不含测试、`dist/`、`node_modules`。
- npm 脚本：
  - `npm run serve`
  - `npm run cli -- <args>`
  - `npm run mcp`
  - `npm run package:server`
  - `npm run verify:package:server`
- `package.json` 增加 `bin.worktodo` 与 `engines.node >= 24`。
- 发布记录分别列出两个附件、版本号、测试结果与 tag。

## 14. 测试策略

### 14.1 仓储契约

把现有 `tests/services/repository-contract.test.js` 中与实现无关的用例抽到 `tests/contract/`，提供 runner：

- IndexedDB fake（现有）
- InMemory（现有 `tests/helpers/fakes.js`）
- SQLite（临时文件）
- HTTP（进程内服务器 + HTTP 适配器）

IndexedDB 专属断言（索引读取、事务中止细节、DOMException 名称）保留在单独测试文件，不进入共享 runner。共享 runner 至少覆盖：CRUD、revision 冲突、唯一约束、排序、空值、搜索、模板与首实例原子性、分类迁移、标签删除、资料关联、导出/替换往返。

### 14.2 Node 侧测试

- SQLite：建库、迁移、schema 过新拒绝、WAL、busy 重试、排序、JSON `tagIds` 查询、Blob 往返、备份目录导入导出。
- HTTP：token、Origin、Host、路径穿越、请求体上限、错误映射、Blob 编码、静态资源 CSP。
- CLI：每个命令的成功与失败路径、`--json`、退出码、ID 前缀歧义、并发冲突。
- MCP：`initialize` 握手、`tools/list`、`tools/call`、stdout 纯净、冲突返回结构。

### 14.3 Web E2E 与扩展 E2E

- 新增 `tests/e2e-web/` 与独立 Playwright 配置；每个 worker 使用独立临时数据目录与独立端口，服务器由 fixture 启停，不提供重置端点。
- 用例通过唯一标题隔离数据；覆盖快速新增、安排日期、完成、撤销、分类/标签、聚焦刷新。
- 扩展 E2E 与并发隔离组保持不变，继续使用 `npm run test:e2e:shared` 与 `npm run test:e2e:conflict`。

### 14.4 门禁

- `npm test` 串行执行：单元与契约测试 → 扩展 E2E → Web E2E。
- `check:syntax` 扩展到 `src/`、`server/`、`cli/`、`mcp/`。
- 现有覆盖率阈值（行 75%、分支 80%、函数 80%）不下调；新增代码必须被测试覆盖。
- 新增「扩展包不含 Node 专属代码」的校验：`verify:package` 检查 zip 条目不包含 `server/`、`cli/`、`mcp/`，并搜索 `node:sqlite` 引用。

## 15. 分阶段实施与验收

### P1：垂直切片

范围：

- `src/data/contracts.js` 与契约测试 runner。
- SQLite 适配器、迁移、WAL、搜索、设置。
- HTTP 服务器、token/Origin/Host、静态资源、单端点。
- Web 运行时抽象与一期视图。
- CLI：`add`、`list`、`done`、`start`、`postpone`、`trash`、`show`、`import`、`export`、`serve`、`doctor`。
- 扩展兼容 JSON 导入。

验收：

1. `npm test` 全绿。
2. `worktodo serve` 后能在 Web 完成「快速新增 → 安排日期 → 完成」闭环。
3. CLI `add/list/done` 与 Web 读写同一数据。
4. 扩展备份 `--replace` 导入后任务、分类、标签、事件、模板数量与源一致。
5. 服务器关闭时 CLI 仍可读写。
6. 服务器与 CLI 并发写触发可识别的 revision 冲突，数据无损坏。
7. 扩展 zip 不含 `server/`、`cli/`、`mcp/` 与 `node:sqlite` 引用。

### P2：Web 完整视图与资料

- 周视图、月历、工作记录、资料收集箱、主题与完整设置。
- 资料上传副本、Web 端导入导出、目录备份。
- 页面聚焦刷新与 `BroadcastChannel` 全链路测试。

### P3：MCP

- stdio JSON-RPC、`initialize` + `tools/*`。
- 工具清单、revision 语义、冲突返回、stdout 纯净测试。
- `worktodo mcp` 与客户端注册文档。

### P4：发布与治理

- 服务器包打包与校验脚本。
- AGENTS.md、README、CONTEXT.md、ADR-0002。
- 两个发布物、版本同步、GitHub Release。

## 16. 文档与治理

- `AGENTS.md`：
  - 把「产品运行时不依赖服务器、网络、Node.js、npm」限定为**扩展**。
  - 新增服务器/CLI/MCP 规则：Node 24+、零第三方运行依赖、数据目录、安全边界、发布物。
  - 新增测试分组与发布流程说明。
- `README.md`：增加服务器与 CLI 快速开始、数据目录、导入扩展备份、MCP 注册。
- `CONTEXT.md`：补充运行时与数据边界说明，不改变领域词汇。
- 新增 `docs/adr/0002-multi-runtime-architecture.md`，记录本次架构决策与被否决的方案。
- 发布记录继续维护在 `docs/releases.md`，两个附件分别记录。

## 17. 风险与缓解

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| `node:sqlite` 仍标记 experimental | API 变化或行为差异 | 固定 Node 24 LTS；所有数据库访问集中在 `server/storage/sqlite/`；契约测试覆盖 |
| 手写 HTTP 服务的安全漏洞 | 本地数据被网页读取或改写 | token + Origin + Host、静态白名单、体积限制、安全专项测试 |
| Dashboard 复用隐藏耦合 | Web 端运行时错误 | 运行时接口显式化；Web E2E；一期只覆盖核心视图 |
| 多进程写入竞争 | 数据损坏或用户困惑 | WAL + busy_timeout + 有界重试；revision 冲突明确返回；并发测试 |
| 两套数据（扩展与服务器）分叉 | 用户以为已同步 | UI/README 明确手工导入边界；不做隐式同步 |
| 备份丢附件 | 服务器恢复不完整 | 服务器目录备份包含 `blobs/`；JSON 导出明确提示 |
| 服务器包与扩展包版本漂移 | 发布混乱 | `package.json` 与 `manifest.json` 版本同步校验 |
| 大 Blob 阻塞事件循环 | 请求延迟 | 单文件 20MB 上限；长事务只出现在导入/迁移；后续可改流式 |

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
| D9 | SQLite 使用显式列 + `tagIds`/`recurrence`/`detail` JSON；标签查询用 JSON1 |
| D10 | 搜索复刻 gram 索引，不使用 FTS5 |
| D11 | 迁移使用 `PRAGMA user_version` + `BEGIN IMMEDIATE` + 迁移前备份 |
| D12 | 文件副本存 `resource_blobs` BLOB，上限 20MB |
| D13 | 服务器备份为目录格式（`backup.json` + `blobs/`）；扩展兼容 JSON 不含副本 |
| D14 | HTTP 单端点 `POST /api/v1/data`，错误码映射到 400/409/500 |
| D15 | 本地 HTTP 使用随机 token + Origin + Host 校验，默认只绑回环 |
| D16 | 静态资源白名单 + 严格 CSP，不服务 popup/background/welcome |
| D17 | Dashboard 通过显式 runtime 接口适配扩展/Web，不伪造 `chrome` |
| D18 | 一期 Web 视图限定核心闭环；周/月/工作记录/资料延后 |
| D19 | CLI 使用完整 UUID 或 ≥4 位唯一前缀；退出码 0/2/3/4/5 |
| D20 | MCP 使用 stdio NDJSON；`update_task` 必须带 revision；不暴露破坏性操作 |
| D21 | 默认端口 4317；数据目录用平台用户数据目录；无配置文件 |
| D22 | 服务器单实例锁；CLI/MCP 允许并发，写入有界重试 |
| D23 | 两个发布包，版本号同源，由打包校验强制 |
| D24 | 契约测试跑四种实现；Web E2E 使用独立临时目录与端口 |
| D25 | P1 垂直切片验收以 7 条标准为准 |
