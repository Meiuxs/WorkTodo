# WorkTodo 项目协作说明

## Design Context

### Users

单人知识工作者，主要在受限办公环境中使用 Chromium，例如工程技术、项目、销售和行政人员。核心工作是用几秒记录临时事项，早上看清今日任务，处理完成、延期或取消，并在之后回顾实际完成的工作。

### Brand Personality

轻快、清晰、高效。界面应让人感到工作在向前推进，但不制造紧张感；文案简短、直接、有行动指向。

### Aesthetic Direction

采用"清透网格"方向：薄荷灰与暖白为底色，深墨绿文字，青绿色作为完成与行动色，橙珊瑚色只用于逾期和需要注意的事项。使用结构化网格、细边界和轻微层级差建立秩序，不使用霓虹渐变、玻璃拟态、发光装饰或堆叠卡片。Popup 强调快速记录，Dashboard 强调今日主线。

### Design Principles

1. **三秒记录**：首要输入框永远容易找到，快速新增只要求标题。
2. **一眼看清**：今日页只突出逾期、下一步和完成进度，低频功能渐进展开。
3. **轻而有序**：用网格、留白和清楚的文字层级代替装饰性组件。
4. **行动可恢复**：完成、延期、取消和删除都给出清晰反馈与可回退路径。
5. **本地可信**：状态、保存、导入和数据风险都用平实文字说明。

## UI 设计规范引用

- 统一设计规范：[docs/superpowers/designs/2026-09-17-worktodo-ui-design.md](docs/superpowers/designs/2026-09-17-worktodo-ui-design.md)。
- 交互评审入口：[docs/review-index.md](docs/review-index.md)。
- 运行时设计令牌：[src/styles/tokens.css](src/styles/tokens.css)。
- Popup、任务编辑抽屉、确认对话框、资料表单和 Toast 必须按设计规范分层；不得新增浏览器原生 `window.confirm`、遮挡主操作的 Toast 或超出视口的长表单弹窗。
- 若实现与规范冲突，先更新规范和 README 的说明，再修改组件，并补充对应的键盘、响应式和无障碍验收。

## Engineering Constraints

- 目标平台：Chromium 110+、统信 UOS、ARM64。
- 扩展使用 Manifest V3、原生 HTML/CSS/JavaScript 和浏览器内置 API。
- 产品运行时不依赖服务器、网络、Node.js、npm 或第三方 CDN。
- 不声明与功能无关的权限，不读取网页内容、浏览历史、密码、Cookie 或剪贴板。
- 任务主数据使用 IndexedDB；`chrome.storage.local` 仅保存设置和轻量元数据。
- AI 总结是可选能力：只有用户点击生成且已授权对应服务地址时才联网，只发送本期统计、完成标题和分类名；不得自动发送任务描述、资料、文件或标签颜色。扩展通过 `optional_host_permissions` 在保存、测试或获取模型时请求访问权限，Web 端由本机服务器代理请求并保留 API Key。
- 所有核心流程必须支持离线、键盘操作和非颜色化状态表达。

## Packaging

- 使用 `npm run package` 生成可导入 Chromium 的扩展压缩包；入口使用 Node.js 内置能力，可在 Windows、UOS/Linux 和 CI 运行，不依赖 PowerShell。
- 使用 `npm run verify:package` 校验 Manifest V3、权限/CSP、ZIP allowlist 以及包名与版本一致性。
- 打包脚本读取 `manifest.json` 的版本号，输出到 `dist/WorkTodo-v<version>.zip`。
- 发布包只包含 `manifest.json` 和 `src/`，不包含测试、文档、`node_modules` 或开发工具。
- 生成的压缩包解压后，在 Chromium 的扩展管理页开启"开发者模式"，选择"加载已解压的扩展程序"，指向解压目录即可安装。
- 修改运行时代码或 `manifest.json` 后，先运行 `npm test`，再运行 `npm run package`。
- 使用 `npm run package:npm` 生成可离线安装的 npm 包 `dist/worktodo-v<version>.tgz`；包内只包含 `cli/`、`mcp/`、`server/`、共享 `src/`、`LICENSE`、`README.md` 与 `docs/cli-mcp-tutorial.md`，不得包含测试、`node_modules` 或开发工具。
- 使用 `npm run verify:npm` 校验离线安装、CLI 命令、MCP 握手与工具调用，并确认 MCP stdout 只有协议消息。修改打包脚本或 CLI/MCP 后必须运行该验证。
- 使用 `npm run package:all` 依次生成扩展包、服务器包与离线 npm 包到 `dist/`。
- 使用 `npm run release:archive` 在打包与三个校验之后归档到 `release/v<version>/`；同版本内容一致时不重写，未打 tag 前允许覆盖。使用 `npm run verify:release` 复核当前版本归档的完整性与哈希。
- `release/` 随代码提交进 Git，是分发与留档来源；`dist/` 只是构建临时目录。历史版本不回填。

## 多运行时

- 扩展运行时不依赖 Node、npm 或网络；服务器、CLI 与 MCP 要求 Node 24+，运行时零第三方依赖。
- 服务器数据目录：Windows `%LOCALAPPDATA%\WorkTodo`，Linux/UOS `${XDG_DATA_HOME:-~/.local/share}/worktodo`。
- 服务器包包含 `server/`、`cli/`、`mcp/`、共享 `src/`、`LICENSE`、`README.md`、`docs/cli-mcp-tutorial.md` 与最小化 `package.json`；扩展包仍只包含 `manifest.json` 与 `src/`。
- 离线 npm 包面向 CLI/MCP 用户与 AI 客户端，包名固定为 `worktodo`，版本号取自 `manifest.json`，运行时零第三方依赖并要求 Node 24+。
- stdio MCP 已提供：入口为 `worktodo mcp` 或 `node mcp/main.js`，提供查询与任务写入共 21 个工具，不提供导入、导出或清空数据。MCP 与 CLI 一样直接打开 SQLite，不经 HTTP；stdout 只输出协议消息，所有日志写 stderr。
- 目录备份导入已提供：`worktodo export --dir <目录>` 与 `worktodo import <目录> --replace`；目录包含 `backup.json` 与 `blobs/`，目录导入会整库替换并强制要求 `--replace`。
- HTTP 只监听回环地址。CLI 导入会直接改写 SQLite，执行前必须停止服务器；MCP 不提供导入/导出/清空；Web 端通过 HTTP 备份端点导入，服务器运行期间即可使用。
- 新增/修改服务端代码后，先运行 `npm test`，再运行 `npm run package:server` 与 `npm run verify:package:server`。

## 测试执行与隔离

- 全量验证入口固定为 `npm test`：依次运行单元测试、共享环境 E2E、并发冲突 E2E 和 Web E2E；不要以单独的 E2E 分组结果替代全量验证。
- `npm run test:e2e:shared` 运行除两个并发编辑冲突用例外的全部 E2E。该组按 Playwright worker 复用扩展实例，并在每条用例前重置扩展数据；这是缩短 E2E 时长的主要手段。
- `npm run test:e2e:conflict` 只运行两个并发编辑冲突用例，固定 `--workers=1`，且每条用例使用独立浏览器环境。不得把这两个用例改回共享环境，也不得移除其保存时序同步点，否则会重新引入跨页面 IndexedDB 竞争导致的偶发失败。
- E2E 用例是否归入冲突隔离组由 `package.json` 中两条用例标题的 `--grep` / `--grep-invert` 共同定义。新增涉及两个 Dashboard/页面同时编辑同一任务 revision 的用例时，必须同步加入该正则表达式并使用 `isolatedExtension` fixture；改名现有两条冲突用例时，也必须同步更新脚本。
- Windows 默认使用 3 个 E2E worker；不要无基准地继续提高该值。变更 worker 数、fixture 生命周期或分组规则后，至少运行一次 `npm test`，并使用 `npm run test:e2e:conflict -- --repeat-each=5` 验证冲突用例稳定性。

## 本地预览（Edge）

- 每次验证（`npm test`）完成后，运行 `npm run preview:edge`（`scripts/preview-edge.mjs`）把最新代码以未打包扩展打开到 Edge；脚本会打印当前 `manifest.json` 的版本号，浏览器里是不是这一版一看便知。
- 加载的是仓库根目录而不是 `dist/` 里的压缩包，所以预览看到的永远是工作区代码；无法运行 Playwright 时，也可以在扩展管理页开启“开发者模式”，选择“加载已解压的扩展程序”并指向仓库根目录。
- 未打包扩展的代码在浏览器启动时读取：重新运行前先关闭上一次的预览窗口，或在 `edge://extensions` 点“重新加载”后刷新工作台页面，否则看到的仍是旧代码。
- 预览使用系统临时目录下的独立配置目录，与日常浏览器数据分开；预览里新建的任务不会出现在日常浏览器中。

## 版本与 GitHub 发布

- 每次准备发布时，都根据本次变更内容升级 `manifest.json` 的版本号；`manifest.json` 是扩展发布版本的唯一来源，`package.json` 的版本号不作为扩展包版本依据。
- 版本号遵循语义化版本：
  - `PATCH`（例如 `1.5.1`）：修复 Bug、兼容性问题、细节优化，且不增加新的主要用户能力。
  - `MINOR`（例如 `1.6.0`）：新增向后兼容的用户功能、页面能力或数据展示能力。
  - `MAJOR`（例如 `2.0.0`）：包含不兼容变更，例如数据结构无法平滑迁移、核心行为改变、权限模型改变或需要用户重新配置。
- 每次发布必须同时完成以下事项：
  1. 更新 `manifest.json` 版本号，并运行 `npm test` 与 `npm run release:archive`（该命令包含三个离线包的打包与校验）。
  2. 确认只包含本次任务相关的改动，用中文提交信息把代码与 `release/v<version>/` 一起提交。
  3. 将提交推送到 GitHub 默认分支。
  4. 创建与版本号一致的带注释 tag，名称为 `v<version>`（例如 `v1.5.0`），注释主题为 `WorkTodo v<version>：<变更摘要>`（摘要一句话概括本次主题、不加句号，例如 `WorkTodo v1.6.1：统一 UX 术语、空状态与无障碍交互`），并推送到 GitHub。
  5. 在 GitHub Releases 页面创建 Release，标题为 `WorkTodo v<version>`（与 tag 注释同一格式），上传 `release/v<version>/` 下的三个离线包，并填写本次变更说明。
  6. 发布后核对默认分支提交、tag、Release 和附件名称/版本号一致，并确认工作区干净。
- 归档必须先于打 tag；已打 `v<version>` tag 的版本不得覆盖归档，包内容有变化必须升级版本号，保证 tag、代码与 Release 附件一致。
- 发布记录至少包含版本号、变更摘要、测试结果、包文件名、GitHub Release 链接和 tag 名称；后续发布不得复用已有版本号、tag 或 Release。

## Git 提交规范

- Git commit message 必须使用中文，简洁说明本次变更的目的或结果。
- 推荐格式：`类型：变更内容`，例如 `修复：资料副本导入时的校验问题`。
- 类型可使用：`新增`、`修复`、`优化`、`重构`、`测试`、`文档`、`构建`、`合并`。
- 提交前确认只包含当前任务相关文件，并在可行时运行对应测试。

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues; use the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Use the single-context layout with root `CONTEXT.md` and `docs/adr/`. See `docs/agents/domain.md`.
