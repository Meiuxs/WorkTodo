# WorkTodo CLI 与 MCP 离线使用教程

本文面向两类使用者：

- 想在终端里批量管理任务的个人用户；
- 想让 Claude Code、Claude Desktop 或其他 AI 客户端通过 MCP 读写 WorkTodo 的开发者。

本教程对应离线 npm 包 `worktodo-v<version>.tgz`。包内已经包含 CLI、stdio MCP、本地 Web 服务和共享运行时代码，运行时零第三方依赖，不需要联网。

## 1. 环境要求

- Node.js 24 或更高版本（CLI 使用 Node 内置的 `node:sqlite`）。
- Windows、Linux 或统信 UOS。扩展本身仍只支持 Chromium 110+。
- 不需要 npm 账号，也不需要访问 npm registry；安装时使用本地 tarball。

检查 Node 版本：

```bash
node --version
```

## 2. 离线安装

### 2.1 全局安装

```bash
npm install -g --offline --no-audit --no-fund ./worktodo-v2.2.0.tgz
worktodo --version
```

安装后 `worktodo` 会出现在 PATH 中。Windows 上会生成 `worktodo.cmd`。

### 2.2 项目内安装

适合把 CLI/MCP 固定在一个项目目录中：

```bash
mkdir worktodo-tools && cd worktodo-tools
npm install --offline --no-audit --no-fund /path/to/worktodo-v2.2.0.tgz
./node_modules/.bin/worktodo --version
```

Windows 使用 `.\node_modules\.bin\worktodo.cmd --version`。如果脚本无法解析，直接使用：

```bash
node ./node_modules/worktodo/cli/main.js --version
```

### 2.3 不安装直接运行

解压 tarball 后也可以直接运行，适合受限环境：

```bash
tar -xzf worktodo-v2.2.0.tgz
node package/cli/main.js --version
node package/cli/main.js mcp --data-dir ./worktodo-data
```

## 3. 数据目录

CLI、MCP 和 Web 服务读写同一个 SQLite 数据库。默认目录：

- Windows：`%LOCALAPPDATA%\WorkTodo`
- Linux / UOS / macOS：`${XDG_DATA_HOME:-~/.local/share}/worktodo`

可以用 `--data-dir <目录>` 或环境变量 `WORKTODO_DATA_DIR` 覆盖：

```bash
worktodo add "写周报" --date today --data-dir ./worktodo-data
WORKTODO_DATA_DIR=./worktodo-data worktodo list today
```

建议先运行体检：

```bash
worktodo doctor --json
```

返回 `integrity: "ok"` 表示数据库完整；`schemaVersion` 与 `expectedSchemaVersion` 不一致时不要继续写入。

## 4. CLI 教程

### 4.1 帮助与版本

```bash
worktodo --help
worktodo --version
```

全局选项必须写在命令之后，例如 `worktodo list today --json`，不能写成 `worktodo --json list`。

### 4.2 创建与查看

```bash
# 默认安排到今天
worktodo add "整理季度复盘"

# 指定日期、开始时间和截止时间
worktodo add "准备周会材料" --date 2026-12-08 --time 09:30 --due-time 11:00

# 放入收集箱
worktodo add "想到的事" --date inbox

# 查看今天、收集箱、本周、已完成、回收站、全部任务
worktodo list today
worktodo list inbox
worktodo list week
worktodo list completed
worktodo list trash
worktodo list all

# 查看单个任务
worktodo show <任务ID前缀>
```

`--date` 接受 `today`、`tomorrow`、`inbox` 或 `YYYY-MM-DD`。

### 4.3 编辑

```bash
worktodo edit <ID前缀> --title "新的标题"
worktodo edit <ID前缀> --description "补充说明"
worktodo edit <ID前缀> --date tomorrow
worktodo edit <ID前缀> --priority high
worktodo edit <ID前缀> --starred true
worktodo edit <ID前缀> --category "工作"
worktodo edit <ID前缀> --tags "客户,本周"
```

优先级为 `none`、`low`、`medium`、`high`。分类和标签使用名称或 ID；名称必须已经存在，CLI 不会自动创建。

### 4.4 推进任务

```bash
worktodo start <ID前缀>
worktodo done <ID前缀>
worktodo postpone <ID前缀> 2026-12-10
worktodo cancel <ID前缀>
worktodo trash <ID前缀>
worktodo untrash <ID前缀>
worktodo restore <ID前缀>
```

- `done` 会级联完成未完成子任务；需要显式确认时加 `--force`。
- `restore` 恢复已完成任务；父任务有已完成子任务时加 `--force`。
- `trash` 只移入回收站，`untrash` 从回收站取回。

### 4.5 搜索

```bash
worktodo search "报价"
worktodo search "客户" --json
```

### 4.6 导出与导入

```bash
# 单文件 JSON 备份
worktodo export ./worktodo-backup.json

# 目录备份（包含 backup.json 和 blobs/）
worktodo export --dir ./worktodo-backup

# 合并导入
worktodo import ./worktodo-backup.json

# 覆盖导入
worktodo import ./worktodo-backup.json --replace

# 目录导入必须显式 --replace
worktodo import ./worktodo-backup --replace
```

导入会直接改写 SQLite。服务器运行时导入会报错，请先停止 `worktodo serve`。

### 4.7 本地 Web 服务

```bash
worktodo serve --port 4317
worktodo serve --port 4317 --open
```

服务只监听回环地址。数据目录与 CLI/MCP 相同；Web 端设置中的 AI Key 保存在服务器数据目录，设置接口不会返回明文 Key。

### 4.8 JSON 输出与退出码

所有命令都支持 `--json`：

```bash
worktodo list today --json
worktodo doctor --json
```

失败时 stderr 输出：

```json
{"ok":false,"error":{"name":"ValidationError","message":"..."}}
```

退出码：

| 退出码 | 含义 |
| --- | --- |
| 0 | 成功 |
| 2 | 用法错误 |
| 3 | 输入或状态校验失败 |
| 4 | 并发编辑冲突 |
| 5 | 数据库、锁或内部错误 |

任务 ID 至少输入 4 位；前缀不唯一时会列出候选。`edit` 可传 `--expect-revision <revision>`，避免覆盖其他页面的编辑。

## 5. MCP 教程

MCP 使用 stdio，不经过 HTTP。`worktodo mcp` 启动后只在 stdout 输出 JSON-RPC 协议消息，所有日志写 stderr；不要把 `npm run mcp` 作为客户端启动命令，因为 npm 会向 stdout 打印横幅。

### 5.1 启动命令

```bash
worktodo mcp
worktodo mcp --data-dir /path/to/worktodo-data
```

项目内安装时：

```bash
node /path/to/node_modules/worktodo/cli/main.js mcp --data-dir /path/to/worktodo-data
```

### 5.2 Claude Code

全局安装后：

```bash
claude mcp add worktodo -- worktodo mcp
```

使用独立数据目录：

```bash
claude mcp add worktodo -- worktodo mcp --data-dir /path/to/worktodo-data
```

如果 Claude Code 找不到 `worktodo`，改用绝对路径：

```bash
claude mcp add worktodo -- node /path/to/node_modules/worktodo/cli/main.js mcp
```

查看是否注册成功：

```bash
claude mcp list
```

### 5.3 Claude Desktop

编辑配置文件：

- Windows：`%APPDATA%\Claude\claude_desktop_config.json`
- macOS：`~/Library/Application Support/Claude/claude_desktop_config.json`
- Linux：`~/.config/Claude/claude_desktop_config.json`

全局安装：

```json
{
  "mcpServers": {
    "worktodo": {
      "command": "worktodo",
      "args": ["mcp"]
    }
  }
}
```

Windows 上如果无法直接解析 `worktodo`，使用 Node 绝对路径：

```json
{
  "mcpServers": {
    "worktodo": {
      "command": "node",
      "args": [
        "C:\\Users\\you\\AppData\\Roaming\\npm\\node_modules\\worktodo\\cli\\main.js",
        "mcp",
        "--data-dir",
        "C:\\Users\\you\\AppData\\Local\\WorkTodo"
      ]
    }
  }
}
```

保存后完全退出并重新打开 Claude Desktop。

### 5.4 其他 MCP 客户端

客户端需要支持 stdio transport。配置项等价于：

- command：`worktodo` 或 `node`
- args：`["mcp"]` 或 `["/abs/path/cli/main.js", "mcp"]`
- 可选：`["--data-dir", "/abs/path/data"]`
- 不需要端口、URL、Token 或网络权限。

### 5.5 手工握手验证

Linux / macOS / Git Bash：

```bash
printf '%s\n' \
  '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"smoke","version":"1"}}}' \
  '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
  '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
  | worktodo mcp --data-dir ./worktodo-data
```

应看到两行 JSON 响应，第二行包含 21 个工具。

### 5.6 工具清单（21 个）

查询工具（10 个）：

| 工具 | 作用 |
| --- | --- |
| `list_today` | 今天到期和已逾期任务 |
| `list_inbox` | 收集箱任务 |
| `list_week` | 指定日期所在自然周 |
| `list_completed` | 指定完成日期区间 |
| `search_tasks` | 按标题和描述搜索 |
| `get_task` | 读取单个任务 |
| `list_subtasks` | 列出子任务 |
| `list_categories` | 列出分类 |
| `list_tags` | 列出标签 |
| `get_summary` | 读取周/月统计摘要 |

写入工具（11 个）：

| 工具 | 作用 |
| --- | --- |
| `create_task` | 新建任务 |
| `update_task` | 修改任务，必须带 `expectedRevision` |
| `start_task` | 开始任务 |
| `complete_task` | 完成任务，可 `force` 级联 |
| `restore_task` | 恢复已完成任务 |
| `postpone_task` | 延期到指定日期 |
| `cancel_task` | 取消任务 |
| `trash_task` | 移入回收站 |
| `untrash_task` | 从回收站取回 |
| `create_category` | 新建分类 |
| `create_tag` | 新建标签 |

MCP 不提供导入、导出或清空数据，避免 AI 客户端误操作整库。

### 5.7 给 AI 的使用提示

可以在客户端里直接这样要求：

- “列出今天和逾期任务，按优先级给出今天最该推进的三件事。”
- “把「准备周会材料」延期到明天，并告诉我 revision。”
- “搜索所有包含「报价」的任务，汇总每项的状态。”
- “读取本周总结，帮我写一段周报。”
- “新建一个明天到期的任务「回复客户邮件」，分类为工作。”

写入前建议让 AI 先调用 `get_task` 或 `list_*` 获取 `revision`，再调用 `update_task`，避免并发覆盖。

## 6. 离线包自检

维护者可以运行：

```bash
npm run package:npm
npm run verify:npm
```

验证内容包括：

- 用 `npm install --offline` 安装 tarball；
- 检查包名、版本、`bin`、Node 版本要求和零依赖；
- 运行 `--version`、`add`、`list`、`done`、`doctor`；
- 启动 MCP，完成 `initialize`、`tools/list` 和工具调用；
- 确认 stdout 只有 JSON-RPC 协议消息。

## 7. 常见问题

### `node:sqlite` 不存在

Node 版本低于 24。升级 Node 后重试；扩展本身不需要 Node。

### 数据库被占用或提示服务器正在运行

先停止 `worktodo serve`。CLI 导入和 MCP 都直接打开 SQLite，同一时间只应有一个写入者。

### MCP 客户端没有工具

- 确认命令是 `worktodo mcp`，不是 `npm run mcp`。
- 确认客户端使用 stdio transport。
- 查看客户端日志中的 stderr；stdout 不应有 npm 横幅或调试输出。
- 运行 5.5 的手工握手，确认本机能启动。

### Windows 找不到 `worktodo`

使用 `node <安装目录>\node_modules\worktodo\cli\main.js`，或在 npm 全局目录中确认 `worktodo.cmd` 存在。

### 权限不足

Linux/UOS 下数据目录需要当前用户可读写。可用 `--data-dir` 指向用户目录，或检查目录权限。

## 8. 卸载

```bash
npm uninstall -g worktodo
```

卸载不会删除数据目录。需要彻底清理时，手动删除对应的 WorkTodo 数据目录。

## 9. 许可

Apache-2.0。详见包内 `LICENSE`。
