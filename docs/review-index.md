# WorkTodo UX 评审入口

当前评审基线：`manifest.json` 版本 `2.2.1`，更新日期 `2026-12-10`。

统一设计规范：[docs/superpowers/designs/2026-09-17-worktodo-ui-design.md](superpowers/designs/2026-09-17-worktodo-ui-design.md)。

## 评审目标

本次重构把 WorkTodo 从“任务列表管理器”调整为“今日推进工作台”，重点验证用户是否能快速完成这条路径：

> 临时记录 → 看清今天 → 推进下一步 → 完成或延期 → 回顾结果

评审重点不是功能数量，而是信息层级、动作优先级、视觉噪点、桌面 Chromium 可用性，以及 390px 窄视口下的降级体验。

按下面的顺序直接打开运行时页面评审；390px 是防止内容溢出的回退验收视口，不代表产品转为移动端设计。

## 推荐评审顺序

### 1. 今日工作台

入口文件：[src/dashboard/index.html](../src/dashboard/index.html)

重点查看：

- 首屏是否第一时间找到“快速记录”。
- “今日进度 / 完成率 / 下一步”是否自然形成阅读顺序。
- 逾期任务是否足够醒目，但没有制造紧张感。
- 空状态是否给出了明确的下一步动作。
- 主界面是否采用清晰的纵向流和 Flex 排列，而不是规则网格或堆叠卡片。

### 2. 快速记录区

相关文件：[src/dashboard/index.html](../src/dashboard/index.html)

验证：

- 只填写标题即可保存。
- 计划日期仍然是可选的次级动作。
- “补充详情”不会打断快速记录路径。
- 保存后仍有撤销反馈。

### 3. Popup

入口文件：[src/popup/popup.html](../src/popup/popup.html)

重点查看：

- 是否先让用户记录，再展示少量今日重点。
- 输入框是否是最明显的主入口。
- Popup 是否避免复制 Dashboard 的全部功能。
- 360–390px 宽度下是否保持清晰。

### 4. 任务编辑抽屉

入口文件：[src/dashboard/index.html](../src/dashboard/index.html)

重点查看：

- “先确定 / 组织任务 / 需要时再补充”的层级是否降低认知负担。
- 标题、计划日期、优先级是否比高级字段更突出。
- 标签、重复规则、子任务和资料能力是否仍然可达。
- 已有任务是否先说明状态与创建/完成时间，再进入可编辑字段。
- 资料行是否显示来源、可打开网页链接，并可解除关联或关联已有资料。
- 校验失败时是否保持抽屉打开并保留输入。

### 5. 资料收集箱

相关文件：[src/dashboard/views/resources-view.js](../src/dashboard/views/resources-view.js)

重点查看：

- 搜索、类型和关联筛选是否各自清楚，筛选为空时是否显示“没有符合条件的资料”而不是“还没有资料”。
- 资料卡是否显示已关联任务，点击任务名能否打开任务详情。
- 网页资料是否提供「打开链接」，资料卡动作是否仍然从左到右可读。
- 「关联任务」对话框能否搜索候选任务、查看并解除已有关系。
- 删除已关联资料时，确认文案是否说明会同时解除关联。

### 6. 总结

相关文件：[src/dashboard/views/summary-view.js](../src/dashboard/views/summary-view.js)（`history-view.js` 保留为兼容导出）

重点查看：

- 是否先看到结论、完成率和本期节奏，再按需展开明细。
- 本地模板是否始终可用，AI 未配置或未授权时是否有清楚的配置入口。
- AI 生成中、失败、完成和复制反馈是否就地呈现，是否给得出重试、停止和调整配置的路径。
- 指标是否辅助理解，而不是成为页面主角。

### 7. AI 总结设置

相关文件：[src/dashboard/views/settings-view.js](../src/dashboard/views/settings-view.js)、[src/services/ai-provider.js](../src/services/ai-provider.js)

重点查看：

- 内网或本地服务能否通过预设、协议、接口地址、模型和鉴权方式完成配置。
- 切换协议或鉴权方式时，字段显隐与默认值是否可预期；“不鉴权”是否隐藏无关字段。
- 「获取模型列表」是否先用当前配置保存，再回填模型候选。
- 额外请求头/参数、超时、温度和最大输出是否收在高级区，错误提示是否可操作。
- 扩展首次访问纯 HTTP 内网地址时，权限申请是否由保存、测试或获取模型这一明确动作触发。

## 视觉与交互方向

- 暖白、薄荷灰、深墨绿、青绿色行动色、珊瑚色提醒色。
- 以留白、细分隔线和清楚的文字层级建立秩序。
- 主工作台采用线性阅读和 Flex 排列，避免规则网格和装饰性卡片。
- 月历保留必要的七列语义结构，不把日历强行改成线性列表。
- 状态不只依赖颜色，同时使用文字、数量、结构和键盘可达性表达。
- 保留离线、IndexedDB、键盘操作和现有路由兼容性。

## 建议评审问题

请评审人重点回答：

1. 第一次打开今日页，是否能在 3 秒内找到记录入口？
2. 是否能一眼判断今天最应该推进什么？
3. 逾期提示是否清楚但不过度打扰？
4. Popup 与 Dashboard 的职责是否足够区分？
5. 编辑抽屉是否仍然感觉字段太多？
6. 在 390px 宽度下，是否有横向溢出、按钮拥挤或导航难以理解？
7. 哪一处仍然显得像“功能堆叠”或产生了不必要的视觉噪点？

## 变更范围

- [src/dashboard/index.css](../src/dashboard/index.css)：主工作台布局、导航、摘要、任务区和响应式视觉。
- [src/dashboard/index.html](../src/dashboard/index.html)：导航分组、快速记录区和编辑抽屉层级。
- [src/dashboard/views/today-view.js](../src/dashboard/views/today-view.js)：今日推进摘要结构。
- [src/dashboard/views/resources-view.js](../src/dashboard/views/resources-view.js)：资料关联筛选、任务入口与网页链接。
- [src/dashboard/views/settings-view.js](../src/dashboard/views/settings-view.js)：AI 协议、鉴权、模型发现与高级参数。
- [src/services/ai-provider.js](../src/services/ai-provider.js)：OpenAI、Anthropic、Gemini 与 Ollama 共享协议层。
- [src/dashboard/task-editor.js](../src/dashboard/task-editor.js)：任务状态元信息与资料行动作。
- [src/popup/popup.css](../src/popup/popup.css)：Popup 记录优先的视觉层级。
- [src/popup/popup.html](../src/popup/popup.html)：Popup 文案和结构。
- [tests/e2e/ux-refactor.spec.js](../tests/e2e/ux-refactor.spec.js)：新增 UX 回归测试。
- [tests/e2e/responsive.spec.js](../tests/e2e/responsive.spec.js)：窄屏与高缩放回归测试。
- [src/styles/tokens.css](../src/styles/tokens.css)：运行时设计令牌与深色主题。
- [manifest.json](../manifest.json)：当前扩展版本 `2.2.1`。

## 验证结果

- 单元测试：当前以 `npm test` 为准，包含单元测试、共享环境 E2E 和并发冲突 E2E。
- 覆盖率门槛：行 75%、分支 80%、函数 80%，通过 `npm run test:coverage` 验证。
- 运行时语法检查：`npm run check:syntax`，覆盖 `src/` 下全部 JavaScript 文件。
- 390px 响应式检查、200% 缩放检查、月历键盘交互与七列结构检查通过。
- 扩展打包校验：`npm run package` 和 `npm run verify:package`。

## Git 版本信息

版本 tag、提交和 Release 以发布流程为准，本文不再固定记录易过期的提交号。
