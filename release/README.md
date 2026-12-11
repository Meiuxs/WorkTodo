# 离线包归档

`release/v<version>/` 保存每个发布版本的三个离线包，随代码一起提交，用于留档和带到内网安装。

## 目录

```
release/
  README.md
  v<version>/
    WorkTodo-v<version>.zip          # Chromium 扩展包
    WorkTodo-Server-v<version>.zip   # 服务器包（含 CLI 与 MCP）
    worktodo-v<version>.tgz          # 离线 npm 包
    SHA256SUMS
    build-info.json
```

每个版本目录只允许上述五个文件。`build-info.json` 记录构建时间、源码提交、Node 版本以及三个包的大小与 sha256；`SHA256SUMS` 可直接用 `sha256sum -c SHA256SUMS` 校验。

## 生成与校验

```bash
npm run release:archive   # 打包三个离线包、运行既有校验并归档到 release/v<version>/
npm run verify:release    # 复核当前 manifest.json 版本对应归档的完整性与哈希
```

`release:archive` 要求：

- `manifest.json` 与 `package.json` 的版本号一致。
- 当前版本尚未打 `v<version>` tag；已发布的版本不允许覆盖。
- 同版本重复执行时，若三个包哈希完全一致则不重写文件；有变化才刷新归档。

## 规则

- 归档必须先于打 tag。发布提交应同时包含代码和 `release/v<version>/`。
- 一旦打了 tag，包内容有任何变化都必须升级版本号，不能复用已发布的版本号与 tag。
- 不要手工修改归档目录中的包或校验文件；需要修正时重新构建并归档。
- `dist/` 只是构建临时目录且被 Git 忽略；`release/` 才是分发与留档来源。

## 带到内网

在联网机器上 `git clone` / `git pull` 后，拷贝整个 `release/v<version>/` 目录（或只拷三个安装包）；也可以在归档后直接拷贝该目录到移动介质。内网机器不需要访问 GitHub 或 npm registry：

- 扩展包：解压后在 Chromium 扩展管理页开启开发者模式，选择“加载已解压的扩展程序”。
- 服务器包：解压后使用 `node server/main.js serve` 或 `node cli/main.js`。
- 离线 npm 包：`npm install -g --offline --no-audit --no-fund ./worktodo-v<version>.tgz`。

历史版本不回填，本目录从下一个发布版本开始出现版本子目录。
