# WorkTodo

WorkTodo 是一个无需构建的 Manifest V3 浏览器扩展。扩展运行时不依赖 Node、npm 或网络资源。

开发期与服务器/CLI 需要 Node.js 24+；扩展最终用户不需要安装 Node.js 或 Playwright。

## 本地测试

1. 运行 `npm ci` 安装开发期测试依赖。
2. 运行 `npm run test:unit` 执行 Node 内置单元测试。
3. 运行 `npm run test:e2e` 在隔离的 Chromium 持久化配置中加载扩展并执行浏览器测试。
4. 运行 `npm test` 串行执行单元测试和 E2E。任一步失败都会返回非零退出码。

Windows 下 E2E 默认使用 Microsoft Edge。可通过 `PLAYWRIGHT_CHANNEL` 指定其他 Chromium 渠道，或通过 `CHROME_PATH` 指定浏览器可执行文件。需要观察交互时可将 `HEADLESS_EXTENSION` 设为 `false`。

开发期视觉预览可在仓库根目录运行 `python -m http.server 4173`，然后打开 `http://127.0.0.1:4173/tests/browser/dashboard-preview.html`。该页面使用轻量浏览器 API 替代层，只用于检查界面，不作为产品运行方式。

测试证据见 `docs/testing/v1.0-test-matrix.md`，发布验收记录见 `docs/acceptance/v1.0-checklist.md`。

## 本地 Web、CLI 与 MCP

服务器、CLI 与 MCP 要求 Node.js 24+，运行时零第三方依赖。Web 工作台、CLI 与 MCP 读写同一个服务器侧 SQLite 数据库：

```bash
# 仓库内开发
npm run serve
npm run cli -- add "写周报" --date today
npm run cli -- list today

# 解压服务器包后（生成的 package.json 没有 scripts）
node server/main.js serve
node cli/main.js add "写周报" --date today
node cli/main.js list today
```

数据目录：Windows `%LOCALAPPDATA%\WorkTodo`，Linux/UOS `${XDG_DATA_HOME:-~/.local/share}/worktodo`；可用 `WORKTODO_DATA_DIR` 覆盖。

完整的安装、命令示例和 AI 客户端配置见 [WorkTodo CLI 与 MCP 离线使用教程](docs/cli-mcp-tutorial.md)。

### Web 工作台

- 工作台复用扩展的今日、收集箱、全部、已完成、回收站、本周、月历、总结、资料收集箱和设置视图；资料支持网页链接、文本片段与本地文件副本。
- 资料收集箱支持按类型、关键词和关联状态筛选；资料卡显示已关联任务并可点击打开，网页资料提供「打开链接」；删除已关联资料会在确认后同时解除关联。任务详情的资料区同样显示来源、打开链接和解除关联，并可从已有资料中搜索关联。
- Web 端在设置中提供 JSON 备份的导入与导出；导入分为合并和覆盖，覆盖前会建立本机恢复点。Web 导入通过 HTTP 备份端点执行，服务器运行期间即可使用。
- 扩展的 IndexedDB 与服务器 SQLite 是两套独立存储，只有备份 JSON 是共享契约；两者之间不做自动同步，需要手工导入导出。

### 离线 npm 包（CLI 与 MCP）

- `npm run package:npm` 生成 `dist/worktodo-v<version>.tgz`，包内包含 `cli/`、`mcp/`、`server/`、共享 `src/`、`LICENSE`、`README.md` 和本教程；不包含测试、其他文档或开发依赖。
- `npm run verify:npm` 会用 `npm install --offline` 安装该 tarball，并验证 CLI 的 `add`、`list`、`done`、`doctor` 以及 MCP 的 `initialize`、`tools/list`、工具调用，同时确认 stdout 只有 JSON-RPC 协议消息。
- 离线安装：`npm install -g --offline --no-audit --no-fund ./worktodo-v<version>.tgz`；安装后使用 `worktodo`、`worktodo mcp` 或 `worktodo serve`。需要 Node.js 24+，运行时零第三方依赖。
- 包名 `worktodo` 与版本号来自 `manifest.json`；本仓库不依赖 npm registry，tarball 可直接拷贝到受限环境安装。

### 发布物与使用文档

- `npm run package:all` 依次生成浏览器扩展、服务器包、离线 npm 包，并把 `README.md`、`docs/cli-mcp-tutorial.md` 与 `LICENSE` 复制到 `dist/`。
- 扩展 ZIP 仍只包含 `manifest.json` 与 `src/`；使用文档放在 `dist/` 中与压缩包并列，不进入扩展包。
- 生成后分别用 `npm run verify:package`、`npm run verify:package:server`、`npm run verify:npm` 校验。

### 目录备份

- `worktodo export --dir <目录>` 生成目录备份：`backup.json` 保存任务与资料元数据，`blobs/` 保存文件副本。
- `worktodo import <目录> --replace` 导入目录备份。目录导入会整库替换，必须显式传入 `--replace`。
- 导入时校验资料 ID 白名单与路径包含关系，拒绝符号链接和超过 20MB 的副本文件；缺失的文件副本会列入结果的 `missingBlobs`，不阻断导入。
- 单文件备份继续使用 `worktodo export <文件>` 与 `worktodo import <文件>`；单文件导入默认合并，传 `--replace` 时覆盖。

### MCP

stdio MCP 与 CLI 一样直接打开 SQLite，不经 HTTP。注册到 Claude Code：

```bash
claude mcp add worktodo -- worktodo mcp
```

仓库内也可用 `npm run mcp`；解压后的服务器包使用 `node mcp/main.js`，离线 npm 包安装后使用 `worktodo mcp`。全局安装或 `npm link` 后可用 `worktodo mcp`。配置客户端时请直接使用 `node mcp/main.js` 或已安装后的 `worktodo mcp`，不要把 `npm run mcp` 当作客户端启动命令：npm 会向 stdout 打印横幅，污染协议流。MCP 进程的 stdout 只输出 JSON-RPC 协议消息，所有日志写 stderr，启动时不输出任何内容。

工具清单（21 个）：

- 查询：`list_today`、`list_inbox`、`list_week`、`list_completed`、`search_tasks`、`get_task`、`list_subtasks`、`list_categories`、`list_tags`、`get_summary`。
- 写入：`create_task`、`update_task`、`start_task`、`complete_task`、`cancel_task`、`trash_task`、`restore_task`、`untrash_task`、`postpone_task`、`create_category`、`create_tag`。

`update_task` 必须携带 `expectedRevision`，避免静默覆盖用户编辑；状态推进工具的 `expectedRevision` 可省略，省略时读取最新 revision，但仍可能因并发写入返回冲突。冲突返回 `isError: true`，内容包含最新任务、最新 revision 与重试说明。`complete_task` 的 `force` 用于确认级联完成未完成子任务，`restore_task` 的 `force` 用于确认级联恢复已完成子任务。

### 导入方式与服务器状态

- CLI 导入会直接改写 SQLite，执行前必须停止服务器。
- MCP 与 CLI 一样直连 SQLite，但只提供查询与任务写入工具，不提供导入、导出或清空数据。
- Web 端导入通过服务器 HTTP 备份端点执行，服务器运行期间即可使用。
- HTTP 只监听回环地址。

> 注意：Node 24 与 `node:sqlite` 在 UOS/ARM64 目标环境验证通过前，服务器包只作为开发预览，不列为可用发布物。

### 总结与 AI 回顾

- 侧栏「总结」页按周或按月回顾实际完成：先给出结论和完成率，再展示关键指标、每日完成节奏与完成明细；周/月切换、前后区间和日期跳转都写入深链，刷新后保持。
- 本地模板总结始终可用，不需要网络；它按固定模板生成纯文本，可一键复制到周报或复盘记录。
- AI 总结是可选项。扩展在「设置 → AI 总结」中配置服务：支持 OpenAI 兼容接口、Anthropic Messages、Google Gemini 与 Ollama；鉴权可选 Bearer、自定义请求头、查询参数或不鉴权，并可填写额外请求头与额外请求参数。服务预设覆盖常见云服务，以及 vLLM、LM Studio、One API、Xinference、Ollama 等本地或内网部署。只有点击生成时才会联网，只发送本期统计、完成标题和分类名，不发送任务描述、资料、文件或标签颜色。
- 设置页可先填写接口地址，再用「获取模型列表」读取服务端模型（OpenAI/Anthropic `/models`、Ollama `/api/tags`、Gemini `/models`）；超时、温度与最大输出可在高级区调整。
- 扩展使用 `optional_host_permissions`，首次保存、测试或获取模型时才会按具体服务地址请求访问权限；纯 HTTP 内网地址同样可用。不授权时总结页会给出明确提示和设置入口。Web 端由本机服务器代理请求，API Key 保存在服务器数据目录，设置接口不返回明文 Key；用户主动导出的备份仍按原有备份格式包含设置。
- 未配置、未启用、无数据、生成中、失败和完成等状态都在总结页内就地反馈，并保留重试、停止、复制和前往设置的恢复路径。

## 离线包归档

- 每个发布版本的三个离线包归档在 `release/v<version>/`，随代码提交进 Git：扩展包 `WorkTodo-v<version>.zip`、服务器包 `WorkTodo-Server-v<version>.zip`、离线 npm 包 `worktodo-v<version>.tgz`，以及 `SHA256SUMS` 和 `build-info.json`。
- `npm run release:archive` 会打包三个离线包、运行既有校验并归档；同版本重复执行时哈希一致则跳过写入，有变化才刷新。`npm run verify:release` 复核当前版本的归档完整性与哈希。
- 已打 `v<version>` tag 的版本不允许覆盖归档，包内容有变化必须升级版本号。历史版本不回填，归档从下一个发布版本开始。
- `dist/` 只是构建临时目录并被 Git 忽略；`release/` 才是分发与留档来源。带到内网时拷贝整个 `release/v<version>/` 目录即可，详细说明见 [release/README.md](release/README.md)。

## UI 设计规范

- 设计规范：[WorkTodo v1.5 UX/UI 设计规范](docs/superpowers/designs/2026-09-17-worktodo-ui-design.md)。这里维护用户任务流、信息架构、视觉令牌、Popup、任务编辑抽屉、确认对话框、Toast、响应式和无障碍约束。
- 交互评审入口：[UX 评审入口](docs/review-index.md)。涉及布局、弹窗或任务流程的修改，先对照该入口和设计规范检查。
- 运行时代码使用 [设计令牌](src/styles/tokens.css)，颜色、间距、圆角、字号和浮层阴影不要在页面样式中重复发明。

### 全局弹窗约定

- 任务的组织单元统一称为「分类」；「收集箱」表示任务尚未安排日期，两者彼此独立。
- Popup 默认将快速记录安排到今天，并显示少量今日重点；日期选项可改为明天或收集箱。任务详情使用 Dashboard 右侧抽屉。
- 删除、永久删除、覆盖导入和有风险的状态确认统一使用产品内 `dialog`，不使用浏览器原生确认框。
- Toast 必须是非阻塞反馈，不能遮挡输入、日期选择或移动端底部操作；需要撤销时提供明确文字按钮。
- 长表单对话框限制在视口内滚动，打开后聚焦首个有效字段，关闭后恢复触发元素焦点。
- 这套规则已同步记录在根目录 [`AGENTS.md`](AGENTS.md)，后续实现和评审以该文件与设计规范为准。

## 版本发布

- 版本发布记录：[docs/releases.md](docs/releases.md)，按版本记录版本号、变更摘要、测试结果、包文件名、GitHub Release 链接和 tag 名称。
- `manifest.json` 的 `version` 是扩展发布版本的唯一来源；升级规则、发布步骤与命名约束见 [`AGENTS.md`](AGENTS.md) 的「版本与 GitHub 发布」。

## 加载已解压扩展

1. 打开 Chrome 的 `chrome://extensions`。
2. 开启右上角“开发者模式”。
3. 点击“加载已解压的扩展程序”，选择本仓库根目录。
4. 点击扩展图标打开 Popup；通过扩展入口打开 Dashboard，并确认开发者工具没有 CSP 或模块错误。

首次安装扩展时会打开 WorkTodo 使用说明，介绍快速记录、分类和任务推进。更新或重新启动扩展不会再次打开；之后可从工作台「设置」中选择「重新查看使用说明」。

分类统一在工作台「设置」中创建和维护。任务详情的分类选择旁提供直达入口；它会在新标签页打开分类管理，保留当前编辑内容，返回后再次聚焦分类选择即可选中新分类。

任务详情按「基本信息、整理、更多选项」组织；日期和优先级便于快速安排，分类与标签集中管理，低频字段通过折叠行按需查看。
