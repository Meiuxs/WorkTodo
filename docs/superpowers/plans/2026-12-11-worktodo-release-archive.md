# WorkTodo 离线包版本归档 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在仓库内建立 `release/v<version>/` 离线包归档，提供归档与校验命令，让三个离线包能按版本提交、校验并带到内网。

**Architecture:** 新增加载纯函数的 `scripts/release-archive-lib.mjs`，由 `scripts/release-archive.mjs` 归档、`scripts/verify-release-archive.mjs` 复核；`dist/` 仍是构建临时目录，`release/` 是提交进 Git 的分发来源。版本号仍只取自 `manifest.json`。

**Tech Stack:** Node.js 24 内置模块（`fs/promises`、`crypto`、`child_process`、`path`）、Node 内置测试运行器、npm scripts。

**Spec:** `docs/superpowers/specs/2026-12-11-worktodo-release-archive-design.md`

## Global Constraints

- 版本号唯一来源是 `manifest.json` 的 `version`，且必须与 `package.json` 一致。
- 历史版本不回填；`release/` 从下一个发布版本开始出现版本目录。
- 已存在 `v<version>` tag 时归档必须拒绝；已发布内容变化只能升版本号。
- 归档目录每个版本只允许五个文件：`WorkTodo-v<version>.zip`、`WorkTodo-Server-v<version>.zip`、`worktodo-v<version>.tgz`、`SHA256SUMS`、`build-info.json`。
- 脚本跨平台（Windows、UOS/Linux、CI），只用 Node 内置能力，不新增依赖。
- `SHA256SUMS` 每行格式为 `<64 位小写十六进制>  <文件名>`，兼容 `sha256sum -c`。
- 文档、脚本与提交信息使用中文。

## Review Focus

- 版本已打 tag 时执行归档：必须报错退出且不动 `release/v<version>/`，不能静默覆盖已发布内容。
- 同版本重复归档且三个包哈希一致：不重写文件，避免产生无意义提交。
- 归档目录缺文件、多文件或文件名版本不符：`verify:release` 必须失败并指出具体文件。
- `SHA256SUMS` 被手工改错、使用大写或行格式损坏：解析必须失败，不能把错误哈希当通过。
- Windows 下替换已存在目录：先删除目标再 rename，不能因目标存在而失败。

---

### Task 1: 归档工具库与单元测试

**Files:**
- Create: `scripts/release-archive-lib.mjs`
- Test: `tests/scripts/release-archive.test.js`

**Interfaces:**
- Consumes: 无。
- Produces:
  - `artifactFileNames(version: string): { extension: string, server: string, npm: string }`
  - `archiveFileNames(version: string): string[]`（三个包名 + `SHA256SUMS` + `build-info.json`）
  - `formatSha256Sums(entries: Array<{ name: string, sha256: string }>): string`
  - `parseSha256Sums(text: string): Array<{ name: string, sha256: string }>`，格式非法时抛 `Error`。

- [ ] **Step 1: 写失败的单元测试**

```js
import assert from 'node:assert/strict';
import test from 'node:test';

import {
  archiveFileNames,
  artifactFileNames,
  formatSha256Sums,
  parseSha256Sums,
} from '../../scripts/release-archive-lib.mjs';

test('artifactFileNames 按版本生成三个离线包文件名', () => {
  assert.deepEqual(artifactFileNames('2.2.1'), {
    extension: 'WorkTodo-v2.2.1.zip',
    server: 'WorkTodo-Server-v2.2.1.zip',
    npm: 'worktodo-v2.2.1.tgz',
  });
});

test('archiveFileNames 包含三个包与两个元数据文件', () => {
  assert.deepEqual(archiveFileNames('2.2.1'), [
    'WorkTodo-v2.2.1.zip',
    'WorkTodo-Server-v2.2.1.zip',
    'worktodo-v2.2.1.tgz',
    'SHA256SUMS',
    'build-info.json',
  ]);
});

test('formatSha256Sums 与 parseSha256Sums 往返一致', () => {
  const entries = [
    { name: 'a.zip', sha256: 'a'.repeat(64) },
    { name: 'b.tgz', sha256: 'b'.repeat(64) },
  ];
  const text = formatSha256Sums(entries);
  assert.equal(text, `${'a'.repeat(64)}  a.zip\n${'b'.repeat(64)}  b.tgz\n`);
  assert.deepEqual(parseSha256Sums(text), entries);
});

test('parseSha256Sums 拒绝损坏或非小写十六进制的行', () => {
  assert.throws(() => parseSha256Sums(`${'A'.repeat(64)}  a.zip\n`), /SHA256SUMS/);
  assert.throws(() => parseSha256Sums('not-a-hash  a.zip\n'), /SHA256SUMS/);
  assert.throws(() => parseSha256Sums('\n'), /SHA256SUMS/);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/scripts/release-archive.test.js`
Expected: FAIL，报找不到 `scripts/release-archive-lib.mjs`。

- [ ] **Step 3: 实现工具库**

在 `scripts/release-archive-lib.mjs` 中实现上述四个导出。校验规则：
- `artifactFileNames` 直接按模板拼接。
- `archiveFileNames` 返回 `[...Object.values(artifactFileNames(version)), 'SHA256SUMS', 'build-info.json']`。
- `formatSha256Sums` 逐行输出并保证结尾换行；哈希必须是 64 位小写十六进制，否则抛 `Error('SHA256SUMS 哈希格式无效：<name>')`。
- `parseSha256Sums` 按 `^([0-9a-f]{64})  (.+)$` 逐行解析，忽略结尾空行；任何非空行不匹配或结果为空都抛 `Error('SHA256SUMS 格式无效：<行内容>')`。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/scripts/release-archive.test.js`
Expected: 4 个用例全部 PASS。

- [ ] **Step 5: 提交**

```bash
git add scripts/release-archive-lib.mjs tests/scripts/release-archive.test.js
git commit -m "测试：新增离线包归档工具库与校验用例"
```

---

### Task 2: 归档脚本、npm 命令与归档说明

**Files:**
- Create: `scripts/release-archive.mjs`
- Create: `release/README.md`
- Modify: `package.json`（scripts）

**Interfaces:**
- Consumes: Task 1 的 `artifactFileNames`、`archiveFileNames`、`formatSha256Sums`、`parseSha256Sums`。
- Produces: `npm run package:all`、`npm run release:archive`。

- [ ] **Step 1: 在 `package.json` 的 scripts 中新增命令**

```json
"package:all": "npm run package && npm run package:server && npm run package:npm",
"release:archive": "npm run package:all && npm run verify:package && npm run verify:package:server && npm run verify:npm && node scripts/release-archive.mjs",
"verify:release": "node scripts/verify-release-archive.mjs"
```

`verify:release` 指向的脚本在 Task 3 创建，本任务先不执行它。

- [ ] **Step 2: 实现 `scripts/release-archive.mjs`**

执行顺序与行为：
1. 读取 `manifest.json` 与 `package.json`；版本不一致直接抛错。
2. 用 `execFile('git', ['tag', '--list', `v${version}`], { cwd: repoRoot })` 检查 tag；输出非空时抛 `版本 v${version} 已打 tag，不能覆盖归档；请先升级 manifest.json 版本号`。
3. 用 `artifactFileNames(version)` 定位 `dist/` 下三个产物；任一缺失时抛错并列出缺失文件名。
4. 读取三个文件，计算 `size` 与 `sha256`（`createHash('sha256').update(buffer).digest('hex')`）。
5. 目标目录 `release/v${version}`。若已存在，读取其 `SHA256SUMS` 并解析；与本次三个哈希完全一致时打印 `release/v${version} 已是最新` 并正常退出，不写文件。
6. 否则写暂存目录 `release/.staging-v${version}`：复制三个产物，写入 `SHA256SUMS`（用 `formatSha256Sums`）与 `build-info.json`；随后 `rm(target, { recursive: true, force: true })`，再 `rename(staging, target)`。
7. `build-info.json` 字段：`version`、`builtAt`（`new Date().toISOString()`）、`git: { commit, commitShort, worktreeDirty }`、`node: process.version`、`files`（`name`、`size`、`sha256`）。`commit` 取 `git rev-parse HEAD`，`commitShort` 取前 7 位；`worktreeDirty` 由 `git status --porcelain` 过滤掉 `dist/` 与 `release/` 开头的行后判断是否仍有输出。

- [ ] **Step 3: 创建 `release/README.md`**

说明：目录结构、五个文件白名单、生成与校验命令、归档必须先于打 tag、已发布版本只能升版本号、不要手工改归档内容、`dist/` 只是临时目录、带到内网时拷贝整个 `release/v<version>/` 或在联网机 `git pull` 后拷贝、`sha256sum -c SHA256SUMS` 的用法。

- [ ] **Step 4: 验证 tag 保护**

Run: `node scripts/release-archive.mjs`
Expected: 非零退出，stderr/输出包含 `已打 tag` 与 `请先升级 manifest.json 版本号`；`release/` 下没有生成版本目录。

- [ ] **Step 5: 提交**

```bash
git add package.json scripts/release-archive.mjs release/README.md
git commit -m "构建：新增离线包版本归档命令与说明"
```

---

### Task 3: 归档校验脚本

**Files:**
- Create: `scripts/verify-release-archive.mjs`

**Interfaces:**
- Consumes: Task 1 的 `archiveFileNames`、`artifactFileNames`、`parseSha256Sums`。
- Produces: `npm run verify:release`。

- [ ] **Step 1: 实现 `scripts/verify-release-archive.mjs`**

校验步骤：
1. 读取 `manifest.json` 与 `package.json`，版本不一致抛错。
2. 目录为 `release/v${version}`；不存在时抛 `当前版本 v${version} 尚未归档（历史版本不回填）；下次执行 npm run release:archive 后可用此命令复核`。
3. `readdir` 后排序，必须与 `archiveFileNames(version)` 排序后完全一致；缺文件或多文件时列出差异。
4. 读取并解析 `SHA256SUMS`；条目数必须为 3，名称集合必须等于 `artifactFileNames(version)` 的三个值。
5. 重新计算三个文件哈希与 size，逐项与 `SHA256SUMS`、`build-info.json` 比对；任一不一致抛错并指出文件。
6. `build-info.json` 的 `version` 必须等于 `manifest.json` 版本。
7. 全部通过时打印 `Release archive verified: release/v<version> (3 packages)`。

- [ ] **Step 2: 验证未归档时的报错**

Run: `node scripts/verify-release-archive.mjs`
Expected: 非零退出，输出包含 `尚未归档`（当前 2.2.1 不回填，这是预期结果）。

- [ ] **Step 3: 运行相关单元测试**

Run: `node --test tests/scripts/release-archive.test.js`
Expected: 全部 PASS。

- [ ] **Step 4: 提交**

```bash
git add scripts/verify-release-archive.mjs
git commit -m "构建：新增离线包归档完整性校验命令"
```

---

### Task 4: 更新协作与发布文档

**Files:**
- Modify: `AGENTS.md`（Packaging 与「版本与 GitHub 发布」）
- Modify: `README.md`（离线包归档说明）
- Modify: `docs/releases.md`（开头说明）

**Interfaces:**
- Consumes: Task 2、Task 3 的命令名。
- Produces: 文档中的发布流程与命令保持一致。

- [ ] **Step 1: 更新 `AGENTS.md`**

Packaging 增补：
- `npm run package:all` 依次生成三个离线包到 `dist/`。
- `npm run release:archive` 校验后归档到 `release/v<version>/`，同版本内容一致时不重写，未打 tag 前允许覆盖。
- `npm run verify:release` 校验当前版本归档。
- `release/` 提交进 Git，是分发与留档来源；`dist/` 只是临时目录。

「版本与 GitHub 发布」调整：
- 第 1 步改为 `npm run release:archive`（内部已包含打包与三个校验）。
- 第 2 步把代码与 `release/v<version>/` 一起提交。
- 第 5 步上传附件改为取 `release/v<version>/` 下的三个文件。
- 增加一条：已打 tag 的版本不得覆盖归档，内容有变化必须升级版本号。

- [ ] **Step 2: 更新 `README.md`**

新增「离线包归档」小节：说明 `release/v<version>/` 的五个文件、`npm run release:archive` 与 `npm run verify:release`、同版本覆盖规则、`dist/` 只是临时目录、带往内网的方式。

- [ ] **Step 3: 更新 `docs/releases.md`**

开头段落补充：从下一个发布版本起，三个离线包归档在 `release/v<version>/` 并随代码提交；历史版本不回填；包体积与 sha256 以本地归档为准，并与 Release 附件核对。

- [ ] **Step 4: 提交**

```bash
git add AGENTS.md README.md docs/releases.md
git commit -m "文档：补充离线包版本归档与发布流程"
```

---

### Task 5: 全量验证、提交与推送

**Files:** 无新增，验证现有工作树。

**Interfaces:**
- Consumes: Task 1–4 的全部产物。
- Produces: 通过测试的提交与推送。

- [ ] **Step 1: 运行全量测试**

Run: `npm test`
Expected: 单元测试、共享 E2E、并发冲突 E2E、Web E2E 全部通过。

- [ ] **Step 2: 验证三个离线包与归档保护**

```bash
npm run package:all
npm run verify:package
npm run verify:package:server
npm run verify:npm
node scripts/release-archive.mjs
```

前四条 Expected: 全部通过。最后一条 Expected: 非零退出并提示 `已打 tag`（2.2.1 已发布，本次不归档，符合“不回填、已发布版本不覆盖”的约束）。

- [ ] **Step 3: 检查工作树只包含本次相关改动**

Run: `git status --short`
Expected: 只有本计划的脚本、测试、文档与 `release/README.md`；`dist/` 被忽略，不出现。

- [ ] **Step 4: 推送**

Run: `git push origin HEAD:main`
Expected: 推送成功；若远端 main 已前进，先 `git pull --rebase origin main` 再重跑本步并重跑 `npm test`。

- [ ] **Step 5: 核对**

Run: `git log --oneline origin/main -5` 与 `git status --short`
Expected: 远端 main 包含本次提交，工作树干净。
