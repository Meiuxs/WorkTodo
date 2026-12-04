# 多运行时架构：扩展、Web、CLI 与 MCP

WorkTodo 在保留 Manifest V3 扩展作为独立离线副本的前提下，新增本地 Web 工作台与 CLI；stdio MCP 在 P2/P3 追加提供。服务器侧以单个 SQLite 文件作为唯一数据源，Web 与 CLI 共享同一套领域与应用服务；HTTP 只作为 Web 工作台的内部传输层，不承诺对外稳定契约。扩展的 IndexedDB 与服务器 SQLite 互不自动同步，只有备份 JSON 是共享契约。此决策对应设计文档中的 D1-D8、D14-D17、D19-D23、D28 与 D30。

## Decision

- **运行时与依赖**：扩展继续使用原生 HTML/CSS/JavaScript，运行时不依赖 Node、npm 或网络；服务器与 CLI 要求 Node.js 24+，运行时零第三方依赖；MCP 计划在 P2 提供并保持同样约束（D2、D8；P1 状态，见下文 P2/P3 落地记录）。
- **存储边界**：服务器侧 SQLite 是 Web 与 CLI 的唯一数据源（P2 的 MCP 也接入同一数据源）；扩展 IndexedDB 是独立离线副本，两套存储通过备份 JSON 手工互通，不做实时同步或自动合并（D1、D6）。
- **共享核心**：`src/` 下的领域层、应用服务与 Dashboard 视图被四种运行时复用；差异只存在于仓储实现与运行时适配层。仓储端口提供 IndexedDB、InMemory、SQLite、HTTP 四种适配器（D3、D7、D17）。
- **进程模型**：CLI 与 MCP 在进程内直连 SQLite，不要求服务器常驻；HTTP 服务只绑定回环地址，启动时生成随机 token，并校验 Host、Origin、静态资源白名单与请求体上限（D4、D15、D16）。
- **发布物**：扩展包只包含 `manifest.json` 与 `src/`；服务器包包含 `server/`、`cli/`、共享 `src/`、`LICENSE`、`README.md` 与最小化 `package.json`；P1 没有 `mcp/` 目录，打包脚本会跳过缺失目录（P1 状态，见下文 P2/P3 落地记录）。两个包的版本号以 `manifest.json` 为源，由校验脚本强制一致（D23）。
- **数据迁移与导入**：CLI 导入使用共享事务作用域、导入前必须停止服务器；Web 导入通过 HTTP 备份端点执行，不需要停止服务器；目录备份已提供并要求 `--replace`（D13、D28；P1 状态，见下文 P2/P3 落地记录）。
- **前置门槛**：P1 在 UOS/ARM64 目标环境验证 Node 24 与 `node:sqlite` 可用之前，服务器包只作为开发预览，不列为可用发布物（D30）。

## Considered Options

- **只保留扩展**：不采用。无法满足终端、脚本和本地 Web 工作台的使用场景，也无法为后续 AI 工具调用提供进程内入口。
- **扩展与服务器实时双向同步**：暂不采用。会引入冲突合并、网络依赖与权限扩张，违背扩展离线可用的核心约束。
- **服务器作为所有运行时的唯一入口**：不采用。CLI 与未来的 MCP 会依赖服务器常驻；P1 改为进程内直连 SQLite，降低运维和故障面。
- **把 Node 代码放进 `src/` 复用**：不采用。`src/` 全量进入扩展包，`node:sqlite` 等模块会污染扩展；服务端代码因此放顶层 `server/`、`cli/`（P2 预留 `mcp/`）。
- **引入 HTTP 框架或第三方依赖**：不采用。受限于零第三方运行依赖与受限办公环境，HTTP 与 ZIP 等能力使用 Node 内置模块手写。
- **开放非回环监听**：暂不采用。P1 没有 HTTPS 与可信网络方案，只允许回环绑定。

## Consequences

- 两套数据会长期并存，界面与文档必须用平实文字说明「不自动同步」，避免用户误以为数据已合并。
- 服务器包与扩展包必须分别打包、分别校验；任何一侧的版本或 allowlist 漂移都会在发布前被 `verify:package` / `verify:package:server` 拦截。
- 服务器数据目录、锁文件与迁移流程成为运维边界：导入前停机、单实例锁与有界写入重试必须由测试覆盖。
- 共享 Dashboard 视图要求运行时能力位显式化，Web 端与扩展端的视图、资料和徽标差异不能靠隐式全局对象区分。
- 在 UOS/ARM64 验证完成前，服务器包只能以开发预览身份出现，发布记录不得把它列为可用发布物。

## P2/P3 落地记录

P2/P3 在 P1 决策之上完成以下实现；与上文冲突处，以本节为准。

- **Web 备份端点**：`/api/v1/backup/preview`、`import`、`export`、`clear` 统一经过进程内共享串行队列，并在外层事务中执行。`import` 与 `clear` 使用 `IMMEDIATE` 事务，`preview` 使用 `DEFERRED`；`export` 因会写 `lastExportedAt` 元数据，一开始就取 `IMMEDIATE` 写锁，避免 WAL 下 `SQLITE_BUSY_SNAPSHOT`。串行队列只覆盖本进程，SQLite 写锁负责跨进程“读取当前数据 → 校验/合并 → 写入”的一致性。
- **目录备份**：`worktodo export --dir <目录>` 以 `backup.json` 保存元数据、`blobs/` 保存文件副本，先写临时目录再原子重命名，失败时清理临时目录；`worktodo import <目录> --replace` 整库替换。导入时对资料 ID 使用 `[A-Za-z0-9_-]+` 白名单并校验解析后的路径仍位于 `blobs/` 内，拒绝 `blobs/` 目录或副本文件为符号链接，单个副本超过 20MB 直接拒绝；缺失副本记录到 `missingBlobs`，不阻断导入。
- **MCP**：stdio + NDJSON，支持 `2025-11-25` 与 `2025-06-18` 协议版本，`initialize` 时优先回显客户端版本，不支持则回退到 `2025-06-18`；提供 10 个查询工具与 11 个写入工具，共 21 个。MCP 与 CLI 一样在进程内直连 SQLite，不要求服务器常驻。
- **stdout 纯净约束**：MCP 的 stdout 只输出 JSON-RPC 协议消息，启动时静默，所有日志写 stderr。因此客户端应直接用 `worktodo mcp` 或 `node mcp/main.js` 启动，不能把会打印 npm 横幅的 `npm run mcp` 当作客户端命令。
- **发布物**：服务器包自 P2/P3 起包含 `mcp/`，`verify:package:server` 强制校验 `mcp/main.js` 存在；扩展包仍只包含 `manifest.json` 与 `src/`。
