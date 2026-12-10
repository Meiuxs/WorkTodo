# WorkTodo 资料融合、任务详情与内网 AI 设置增强 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让资料与任务形成可往返的闭环，补齐任务详情的状态/时间与资料动作，并把 AI 总结配置扩展到内网私有模型常用的多协议鉴权与参数。

**Architecture:** 资料仓储的 `list` 增加 `attachedOnly` 与 `includeTaskIds`，资料页据此显示关联任务并支持反向打开任务；任务抽屉只使用已有任务对象增加元信息与资料动作。AI 配置在共享 `ai-provider.js` 中扩展为「协议 + 鉴权方式 + 额外头/参数」，扩展、Web 与服务器共用同一套请求构造、响应解析和模型发现。

**Tech Stack:** 原生 HTML/CSS/JavaScript、IndexedDB、Node 24 内置能力、SQLite、Playwright、node:test。

**Spec:** `docs/superpowers/specs/2026-12-10-worktodo-resource-ai-integration-design.md`

## Global Constraints

- 扩展保持 Manifest V3、无构建、离线优先；不新增运行时依赖。
- 不声明与功能无关的权限；`http://*/*` 仅加入 `optional_host_permissions`，仍由用户动作触发申请。
- 所有界面文案使用简体中文，动作名称直接、具体；状态不只依赖颜色。
- 任何新增交互必须支持键盘，并在 390px 下不横向溢出。
- 修改运行时代码后先运行 `npm test`，再运行 `npm run package` 与 `npm run verify:package`。
- 现有 AI 代理消息契约 `POST /api/v1/ai/summary {messages}` 保持不变；新增模型发现端点独立。

---

### Task 1: 扩展 AI 协议与鉴权配置

**Files:**
- Modify: `src/services/ai-provider.js`
- Test: `tests/services/ai-summary-service.test.js`

**Interfaces:**
- Produces: `AI_PROTOCOLS = ['openai','anthropic','gemini','ollama']`
- Produces: `normalizeAiConfig(value)` 返回 `{ enabled, protocol, baseUrl, model, apiKey, authMode, authHeader, authPrefix, extraHeaders, extraBody, timeoutMs, temperature, maxTokens, systemPrompt }`
- Produces: `buildChatRequest(config, messages) -> { url, init }`
- Produces: `extractAiText(payload) -> string`
- Produces: `listAiModels({ config, fetchImpl, signal, timeoutMs }) -> Promise<string[]>`

- [x] 写失败测试：配置归一化包含新字段与默认值；Anthropic 请求路径 `/v1/messages`、头 `x-api-key` 与 `anthropic-version`、system 提到顶层；Gemini 路径含 `/models/{model}:generateContent` 与 `key` 查询参数、body 使用 `contents/systemInstruction`；自定义请求头与查询参数鉴权；Gemini/Responses 响应解析；模型列表解析。
- [x] 运行 `npm run test:unit -- tests/services/ai-summary-service.test.js`，确认失败。
- [x] 实现协议默认值、鉴权应用、请求体构造、响应解析、模型发现。
- [x] 再跑同一测试直到通过。

### Task 2: AI 服务与服务器模型发现

**Files:**
- Modify: `src/services/ai-summary-service.js`
- Modify: `server/http/ai.js`
- Modify: `server/http/server.js`
- Modify: `server/app.js`
- Modify: `src/web/main.js`
- Test: `tests/services/ai-summary-service.test.js`、`tests/server/redacting-settings.test.js`

**Interfaces:**
- Produces: `AiSummaryService.listModels({ config = null, signal = null }) -> Promise<string[]>`
- Produces: `createAiModelsHandler({ settingsRepository, fetchImpl }) -> async () => ({ models })`
- Produces: `POST /api/v1/ai/models`，返回 `{ ok: true, result: { models: string[] } }`

- [x] 写失败测试：服务层把 `listModels` 委托给传输层；服务器 handler 读取设置并返回模型名。
- [x] 运行测试确认失败。
- [x] 实现服务方法、服务器 handler、路由与 Web 传输。
- [x] 运行测试确认通过。

### Task 3: AI 设置界面与权限

**Files:**
- Modify: `src/dashboard/views/settings-view.js`
- Modify: `manifest.json`
- Modify: `src/dashboard/views/summary-view.js`
- Test: `tests/e2e/ai-summary.spec.js`

**Interfaces:**
- Consumes: `AI_PRESETS`、`AI_PROTOCOL_LABELS`、`AiSummaryService.listModels`
- Produces: 设置表单控件 `[data-ai-auth-mode]`、`[data-ai-auth-header]`、`[data-ai-auth-prefix]`、`[data-ai-timeout]`、`[data-ai-temperature]`、`[data-ai-max-tokens]`、`[data-ai-extra-headers]`、`[data-ai-extra-body]`、`[data-ai-models]`、`[data-ai-fetch-models]`

- [x] 写 E2E：切换 Anthropic 预设后协议、地址、模型、鉴权字段正确；切换鉴权方式显示/隐藏字段；模拟 `/models` 后“获取模型”填充 datalist；保存后设置持久化。
- [x] 运行该 E2E 确认失败。
- [x] 实现预设分组、字段联动、JSON 校验、保存/测试/模型发现；更新权限与总结页协议展示。
- [x] 运行 E2E 确认通过。

### Task 4: 资料仓储关联查询

**Files:**
- Modify: `src/data/resource-repository.js`
- Modify: `server/storage/sqlite/resource-repository.js`
- Modify: `tests/helpers/fakes.js`
- Modify: `src/services/resource-service.js`
- Test: `tests/contract/repository-suite.js`、`tests/data/fakes-contract.test.js`、`tests/server/sqlite-resource-repository.test.js`

**Interfaces:**
- Produces: `repository.list({ type, text, unattachedOnly, attachedOnly, includeTaskIds })`，`includeTaskIds` 为真时每项带 `taskIds: string[]`。
- Produces: `ResourceService.list(options)` 透传全部选项。

- [x] 写契约测试：关联筛选与 `taskIds` 在三种仓储实现中一致。
- [x] 运行测试确认失败。
- [x] 实现 IndexedDB、SQLite、内存 fake 与 service 透传。
- [x] 运行全部仓储测试确认通过。

### Task 5: 资料页关联闭环

**Files:**
- Modify: `src/dashboard/views/resources-view.js`
- Modify: `src/dashboard/index.css`
- Test: `tests/e2e/resources-inbox.spec.js`

**Interfaces:**
- Consumes: `resourceService.list({ attachedOnly, includeTaskIds })`、`resourceService.listTaskIds`、`onEdit(taskId)`
- Produces: `[data-resource-link-filter]`、`[data-resource-task-open]`、`[data-resource-link-open]`、`[data-resource-linked-list]`、`[data-resource-associate-search]`

- [x] 写 E2E：创建资料并关联任务后，资料卡显示任务名；点击任务名打开任务抽屉；关联筛选切换；已关联资料删除成功并解除关联；网页资料“打开链接”可见。
- [x] 运行 E2E 确认失败。
- [x] 实现筛选、卡片关联信息与动作、关联对话框搜索/解除、删除 force 语义与 CSS。
- [x] 运行 E2E 确认通过。

### Task 6: 任务详情元信息与资料动作

**Files:**
- Modify: `src/dashboard/index.html`
- Modify: `src/dashboard/task-editor.js`
- Modify: `src/dashboard/resource-picker.js`
- Modify: `src/dashboard/app.js`
- Modify: `src/dashboard/index.css`
- Test: `tests/e2e/task-editor-first-screen.spec.js`、`tests/e2e/resource-task-editor.spec.js`

**Interfaces:**
- Produces: `[data-editor-meta]` 显示状态与时间。
- Produces: 资料行 `[data-resource-open]`、`[data-resource-detach]`；资料区 `[data-resource-link-existing]`。
- Produces: `openResourcePicker(taskId, source, { focus: 'new' | 'existing' })`

- [x] 写 E2E：已有任务显示“待办 · 创建于”；完成后打开显示完成时间；资料行显示来源并可打开链接；“关联已有资料”搜索并关联。
- [x] 运行 E2E 确认失败。
- [x] 实现元信息、资料行动作、选择器搜索与焦点选项、CSS。
- [x] 运行 E2E 确认通过。

### Task 7: 规范、README 与全量验证

**Files:**
- Modify: `docs/superpowers/designs/2026-09-17-worktodo-ui-design.md`
- Modify: `README.md`
- Modify: `docs/review-index.md`（仅当入口清单需要同步）
- Test: `npm test`、`npm run package`、`npm run verify:package`、`npm run package:npm`、`npm run verify:npm`

- [x] 更新 §4.4/§4.6 的资料动作、关联展示与 AI 设置说明，更新日期。
- [x] 更新 README 的 AI 协议与资料关联说明。
- [x] 运行 `npm test`，修复回归。
- [x] 运行 `npm run package`、`npm run verify:package`、`npm run package:npm`、`npm run verify:npm`。
- [x] 运行 `npm run preview:edge` 做最终人工预览。
