# WorkTodo 离线包版本归档设计

## 背景与目标

三种离线包（扩展、服务器、离线 npm）目前只输出到 `dist/`，而 `dist/` 被 Git 忽略；发布后唯一长期存放点是 GitHub Release 附件。需要把包带到内网安装时，本机一旦清理目录或更换机器，就只能重新构建，且无法保证与已发布包逐字节一致。

目标：在仓库内建立按版本号维护的离线包归档，让 `git clone` / `git pull` 或直接拷贝目录即可拿到任意已归档版本的全部离线包，并能在归档时校验完整性。

## 非目标

- 不回填历史版本，从下一个发布版本开始归档。
- 不自动上传 GitHub Release、不自动打 tag、不自动升级版本号。
- 不引入 Git LFS、云盘或外部包库。
- 不修改三个离线包的内容与打包规则。

## 约束

- 每版三个包约 0.76 MB，会永久进入 Git 历史；当前仓库 pack 约 103 MB，可接受。
- `manifest.json` 的 `version` 是唯一版本来源；`package.json` 版本需与之一致（现有校验已强制）。
- `AGENTS.md` 规定已发布的版本号、tag、Release 不得复用。
- ZIP 构建无时间戳且压缩级别固定，同一份源码重出扩展包/服务器包可逐字节一致；npm 包的 tgz 不保证确定。
- 脚本必须跨平台（Windows、UOS/Linux、CI），只用 Node 内置能力。

## 方案对比

- **A. 仓库内版本目录（选用）**：`release/v<version>/` 提交进 Git，内含三个包与校验元数据。换机器、断网都能直接取得；代价是每版约 0.76 MB 进入 Git 历史。
- B. 本地目录 + 从 GitHub Release 拉取：仓库干净，但恢复依赖能访问 GitHub，纯内网机器无法使用。
- C. Git 只存索引、包体本地存：仓库最小，但仍存在“包体从哪来”的外部依赖，索引与实际文件可能脱节。

选择 A：内网交付要求包体与校验值在同一个可拷贝的目录里自洽，Git 是最可靠的载体。

## 设计

### 目录结构

```
release/
  README.md                     # 归档说明：目录约定、生成命令、同版本规则
  v<version>/
    WorkTodo-v<version>.zip
    WorkTodo-Server-v<version>.zip
    worktodo-v<version>.tgz
    SHA256SUMS
    build-info.json
```

- `release/README.md` 只放一份，版本目录内不重复说明文件。
- 版本目录只允许上述五个文件；校验脚本按白名单检查。
- `dist/` 继续作为构建临时目录并保持被忽略；`release/` 是分发与留档的唯一来源。

### 命令

新增 npm scripts：

- `package:all`：依次运行 `package`、`package:server`、`package:npm`，产物仍在 `dist/`。
- `release:archive`：运行 `package:all`、三个既有 `verify:*`，再执行 `scripts/archive-release.mjs`，把产物归档到 `release/v<manifest.version>/`。
- `verify:release`：执行 `scripts/verify-release-archive.mjs`，校验当前 `manifest.json` 版本对应归档目录的完整性与哈希。

发布流程相应变为：

1. `npm test`
2. `npm run release:archive`
3. 提交代码与 `release/v<version>/`
4. 打 tag、推送、创建 Release，附件直接取 `release/v<version>/` 下的三个文件
5. `npm run verify:release` 可在提交前后任一时点复核

### archive-release.mjs

1. 读取 `manifest.json`，校验三段式版本号。
2. 确认 `dist/` 下三个产物存在，且文件名与版本号一致。
3. 通过 `git tag --list v<version>` 检查该版本是否已打 tag；存在则拒绝归档并提示先升级版本号。
4. 计算三个文件的 size 与 sha256。
5. 写入暂存目录 `release/.staging-v<version>/`，再替换 `release/v<version>/`。
6. 若目标目录已存在且三个文件哈希完全一致，则不重写文件（避免同版本重复执行产生无意义提交），只输出“已是最新”。
7. 生成 `SHA256SUMS`：每行 `<小写 sha256>  <文件名>`，兼容 `sha256sum -c`。
8. 生成 `build-info.json`。

### build-info.json

```json
{
  "version": "2.2.2",
  "builtAt": "2026-12-11T08:00:00.000Z",
  "git": { "commit": "<完整 SHA>", "commitShort": "<7 位>", "worktreeDirty": true },
  "node": "v24.x.x",
  "files": [{ "name": "WorkTodo-v2.2.2.zip", "size": 222170, "sha256": "..." }]
}
```

`worktreeDirty` 表示构建时除 `dist/`、`release/` 外存在未提交改动；发布流程中该值通常为 `true`（版本号与发布提交尚未生成），属于正常情况。

### 同版本与已发布版本规则

- 打 tag 前重复执行 `release:archive`：允许覆盖 `release/v<version>/`，内容有变化才重写。
- 已存在 `v<version>` tag：脚本拒绝归档；内容有任何变化都必须升级版本号，保持 tag、代码与附件一致。
- 不允许手工编辑归档目录内的包或校验文件；需要修正时重新执行构建与归档。

### 文档更新

- `AGENTS.md`：Packaging 增补三个命令；「版本与 GitHub 发布」明确归档先于打 tag、Release 附件取自 `release/v<version>/`、已发布版本不得覆盖。
- `README.md`：说明离线包归档位置与常用命令，指出 `dist/` 只是构建临时目录。
- `docs/releases.md`：注明从下一个版本起包体归档在 `release/v<version>/`，历史版本不回填，包体积与 sha256 以本地归档为准。

### 验证

- `verify-release-archive.mjs` 检查：版本目录存在、文件名与版本一致、五个文件齐全且无多余文件、`SHA256SUMS` 可解析且哈希与文件匹配、`build-info.json` 版本与 `manifest.json` 一致、文件 size 与记录一致。
- 新增单元测试覆盖 `SHA256SUMS` 的生成/解析与白名单文件名，避免格式漂移。
- 首次实际归档安排在下一个版本发布时，用真实产物跑通完整流程；回填不在本次范围。

## 留给实现者

- 脚本内部函数拆分与命名，以及是否把公共逻辑抽到独立模块。
- 暂存目录替换在 Windows 上的细节实现（先删除目标再 rename）。
- 是否为 `*.zip`、`*.tgz` 增加 `.gitattributes` 的 binary 标记。
- 归档目录 README 的具体措辞。
