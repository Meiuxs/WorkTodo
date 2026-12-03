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

## 本地 Web 与 CLI

服务器与 CLI 要求 Node.js 24+，运行时零第三方依赖；stdio MCP 计划在 P2 提供，P1 不包含 `mcp/` 目录。Web 工作台与 CLI 读写同一个服务器侧 SQLite 数据库：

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

当前 `import` 只读取单个备份 JSON 文件；目录备份导入计划在 P3 提供，并会要求显式 `--replace`。

HTTP 只监听回环地址。扩展的 IndexedDB 与服务器 SQLite 是两套独立存储，只有备份 JSON 是共享契约；两者之间不做自动同步，需要手工导入导出。

> 注意：Node 24 与 `node:sqlite` 在 UOS/ARM64 目标环境验证通过前，服务器包只作为开发预览，不列为可用发布物。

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
