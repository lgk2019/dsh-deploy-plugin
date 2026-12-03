# Deploy · DSH 服务器部署插件

> 在 DeepSeek Harness 里用一句话把本地项目部署到 Linux 服务器：上传或拉代码 → 安装依赖 → 构建 → 切换版本 → 启服务 → 健康检查，留下可审计的报告、权限记录和启停脚本。

[![DSH](https://img.shields.io/badge/DeepSeek%20Harness-%E2%89%A50.2.2-6f5bff)](#安装)
[![Node](https://img.shields.io/badge/Node.js-%E2%89%A522.19-3ecf8e)](#安装)
[![License](https://img.shields.io/badge/license-MIT-blue)](#license)
[![Tools](https://img.shields.io/badge/tools-26-1f8f4e)](#工具清单)
[![Version](https://img.shields.io/badge/version-1.7.1-ff8a3d)](CHANGELOG.md)

---

## 界面预览

| 概览 | 任务进度 |
|---|---|
| ![概览](docs/images/overview.png) | ![任务进度](docs/images/tasks.png) |

| 部署报告（列表） | 部署报告（阅读，左表右文） |
|---|---|
| ![文档列表](docs/images/documents-list.png) | ![分栏阅读](docs/images/documents-split.png) |

---

## 它解决什么问题

手写 `scp` + `ssh` 部署脚本的问题很具体：**不知道上一次改了什么、失败了怎么退回去、这台机器上到底开放了什么权限**。本插件把这几件事变成流水线的一次执行：

| 你担心的 | 插件怎么处理 |
|---|---|
| 「新版本起不来，旧版本还在吗？」 | 每次部署到 `releases/<时间戳-id>`，`current` 软链切换；失败自动回滚到上一版 |
| 「我在服务器上装了什么、开了哪些端口？」 | 每次部署单独出一份**权限与系统变更记录**，含 `SHOW GRANTS` 原文与可回收项 |
| 「构建日志在哪？」 | 面板实时看步骤 + 流式日志，报告里也留完整时间线 |
| 「改一行代码要重装 10 分钟依赖」 | 本机构建沙箱可保留复用；也可只在服务器上装一次 |
| 「部署完谁验收的？」 | 部署完成进入「待确认」，由人点确认，可选保留/清除构建沙箱 |

### 功能一览

- **两种源码方式**：上传本机目录（`upload`）或从 Git 仓库拉取（`git`）；两种都配了就一定会先问用哪个
- **两种构建位置**：服务器上构建，或本机沙箱构建后只上传产物（`buildOn=local`）
- **版本化与回滚**：`releases/<id>` + `current`，保留 N 份，`rollbackOnFailure` 失败自动回退
- **部署确认门**：成功后 `awaiting_confirm`，面板一键「确认部署完成」，顺便决定沙箱留不留
- **交付物自动生成**：部署报告、权限文档、`start.sh/stop.sh/restart.sh/status.sh`
- **两个监控面板**：DSH 内「部署」视图页 + 独立网页面板（默认 `127.0.0.1:7317`）
- **26 个工具**：服务器/项目管理、部署、进度、报告、权限、服务控制、日志、资源、批量操作、审计

---

## 安装

### 方式一：插件市场

在 DSH 的「插件市场」里搜索 `dsh-deploy-plugin` 安装，或者直接：

```text
plugin_manager install_bundle(target:github:lgk2019/dsh-deploy-plugin)
```

### 方式二：本地 tgz（离线、可控版本）

```text
plugin_manager install_bundle(file:/绝对路径/dsh-deploy-plugin-1.7.1.tgz)
```

### 方式三：源码安装（开发用）

```bash
git clone https://github.com/lgk2019/dsh-deploy-plugin
cd dsh-deploy-plugin
npm i -D typescript@5.8.3
node node_modules/typescript/bin/tsc -p tsconfig.build.json   # 产物进 lib/
```

> git 方式安装**不会**执行构建，因此 `lib/` 必须已经提交到仓库。

装完**重启 DSH**，对话页面标题下方的视图标签里会多出一个「部署」。

插件数据默认在 `~/.dsh-deploy-plugin/`：

```
~/.dsh-deploy-plugin/
├── store.json                 服务器与项目配置（密码、env 值 AES-256-GCM 加密）
├── .master.key                主密钥（删了已存密码就解不开）
├── audit.jsonl                操作审计（谁在什么时候部署了什么）
├── progress/<release>.jsonl   每次部署的进度事件
└── reports/<project>/         部署报告 + 权限记录（Markdown）
```

---

## 5 分钟上手

### 1. 登记一台服务器

```text
harness_configure_server  id=prod-01 host=192.168.1.10 username=deploy password=****** timeout=45
harness_test_connection   serverId=prod-01
```

`test_connection` 会顺手报告 Node/Git 版本与磁盘余量——没装 Node 也能过（纯 Docker 服务器常见）。

### 2. 登记一个项目

```text
harness_save_project  id=my-app name="My App" serverId=prod-01 \
                      codeSource=upload localPath=D:\code\my-app \
                      remotePath=/home/deploy/my-app port=8080 \
                      installCommand="npm ci" buildCommand="npm run build" \
                      startCommand="cd /home/deploy/my-app/current && ./scripts/start.sh" \
                      stopCommand="systemctl stop my-app" \
                      services=["my-app"] \
                      healthCheck={"enabled":true,"type":"http","path":"/health","expectedStatus":200}
```

字段太多记不住没关系：只要 `id` / `name` / `serverId` / `remotePath`，其余有默认值。

### 3. 先看计划，再执行

```text
harness_deploy_plan  projectId=my-app      # 告诉你会做什么、需要你决定什么
harness_deploy       projectId=my-app      # 真正执行
```

`deploy_plan` 会回答三个问题：**代码从哪来**（本机 / 仓库）、**在哪构建**（服务器 / 本机沙箱）、**怎么判断成功**（健康检查 URL 与状态码）。

### 4. 盯着进度

```text
harness_deploy_progress  releaseId=20261203113624-22fa-e
```

或者直接开面板看动画般的步骤滚动（下面有截图）。

### 5. 验收

部署成功会停在 `awaiting_confirm`。在面板点「确认部署完成」，或：

```text
harness_confirm_deploy  projectId=my-app sandbox=keep    # keep 复用沙箱 / remove 释放磁盘
```

### 6. 事后翻账

```text
harness_deploy_history      projectId=my-app
harness_deploy_report       projectId=my-app releaseId=...
harness_deploy_permissions  projectId=my-app releaseId=...
```

---

## 页面在哪

插件提供**两个入口**，数据完全一致：

### ① DSH 内页面（推荐）

重启 DSH 后，对话页标题下方那排视图标签（对话 / 轨迹 / …）里会多一个「部署」，点开即可。看到的就是完整面板，右上角「在浏览器打开」优先用 DSH 内置浏览器打开独立面板，没有内置浏览器时才调用系统浏览器。

### ② 独立网页面板

```text
harness_dashboard     # 返回形如 http://127.0.0.1:7317
```

默认只监听 `127.0.0.1`，端口被占用会自动往后找一个（最多试 12 个）。想改地址/端口：

```jsonc
// DSH 配置里给插件的 config
{ "dashboardEnabled": true, "dashboardPort": 7317, "dashboardBind": "127.0.0.1" }
```

面板包含 7 个标签页：

| 标签页 | 内容 |
|---|---|
| 概览 | 6 个指标卡、待确认部署、最近部署、面板自身的路径信息 |
| 部署历史 | 全量表格：时间/项目/服务器/路径/端口/服务/状态/确认时间/报告·权限·脚本 |
| 任务进度 | 任务列表 + 步骤时间线 + 流式日志 |
| 部署报告 | Markdown 报告列表，点「查看」左表右文分栏阅读，可「取消查看」收回 |
| 权限文档 | 同上，系统级变更记录 |
| 项目 | 每个项目的源码方式、构建位置、健康检查、env 键名、版本数 |
| 服务器 | 已登记服务器（密码永不回显） |

---

## 部署是怎么发生的

```
connect ─ preflight(磁盘/权限) ─ fetch(上传或 git clone)
   └─ pre_deploy(可选) ─ install ─ build(可选) ─ post_deploy(可选)
        └─ stop_old(可选) ─ activate(ln -sfn) ─ start ─ health ─ facts ─ scripts ─ prune
```

- 任一步失败且 `rollbackOnFailure=true` 且有上一版本：停服务 → 切回上一版 → 起服务 → 健康检查，release 记为 `rolled_back`
- `buildOn=local` 时，install/build 在本机临时沙箱执行，只把产物上传（默认排除 `node_modules`、`.git`、`__pycache__` 等）
- 健康检查支持 `http`（默认打 `http://127.0.0.1:<port><path>`）、`tcp`、`command`
- 保留策略默认 3 份：`find releases -mindepth 1 -maxdepth 1 -type d | sort | head -n -3` 之外的删掉

---

## 每次部署产出什么

服务器上（`<remotePath>`）：

```
releases/20261203113624-22fa-e/    本次代码
current -> releases/2026.../       软链
scripts/{start,stop,restart,status}.sh
reports/20261203113624-22fa-e.md
reports/20261203113624-22fa-e-permissions.md
```

本机（`~/.dsh-deploy-plugin/reports/<project>/`）是同两份文档的副本。

**部署报告** 10 节：概要 / 服务器信息 / 部署路径 / 命令脚本 / 配置信息快照（脱敏）/ 环境变量 / 部署后状态 / 步骤时间线 / 失败详情 / 权限记录指引。
**权限记录** 8 节：接入与提权 / 网络暴露面 / 服务单元 / 文件与目录权限 / 数据库与缓存授权（含 `SHOW GRANTS` 原文）/ 安装的软件包 / 生成的脚本 / 可回收项。

---

## 工具清单

<details>
<summary><b>服务器（5）</b></summary>

| 工具 | 说明 |
|---|---|
| `harness_configure_server` | 新增/修改服务器，密码加密落盘 |
| `harness_list_servers` | 列出服务器（密码脱敏） |
| `harness_remove_server` | 删除服务器及其项目（危险） |
| `harness_test_connection` | SSH / Git / 磁盘连通性 |
| `harness_resource_overview` | 主机、负载、内存、磁盘、端口状态 |
</details>

<details>
<summary><b>项目（4）</b></summary>

| 工具 | 说明 |
|---|---|
| `harness_save_project` | 新增/修改项目，含命令安全校验 |
| `harness_list_projects` | 列项目（env 只回键名） |
| `harness_get_project` | 单项目详情 + 最近版本 |
| `harness_remove_project` | 删除项目（危险） |
</details>

<details>
<summary><b>部署（4）</b></summary>

| 工具 | 说明 |
|---|---|
| `harness_validate_config` | 不动手也能校验配置 |
| `harness_deploy_plan` | 部署前的计划与待确认问题 |
| `harness_deploy` | 一键部署（`mode` 决定源码来源） |
| `harness_rollback` | 回滚到指定版本或上一版 |
</details>

<details>
<summary><b>确认（2）</b></summary>

| 工具 | 说明 |
|---|---|
| `harness_confirm_deploy` | 确认部署完成 + 决定沙箱去留 |
| `harness_pending_confirmations` | 谁还在等确认 |
</details>

<details>
<summary><b>进度与报告（5）</b></summary>

| 工具 | 说明 |
|---|---|
| `harness_deploy_progress` | 实时进度事件与折叠摘要 |
| `harness_deploy_report` | 部署报告 Markdown |
| `harness_deploy_permissions` | 权限与系统变更记录 |
| `harness_deploy_history` | 跨项目部署历史 |
| `harness_dashboard` | 面板地址 |
</details>

<details>
<summary><b>运维（5）</b></summary>

| 工具 | 说明 |
|---|---|
| `harness_list_releases` | 版本列表与状态 |
| `harness_service_control` | start/stop/restart/status/health |
| `harness_read_logs` | journald / pm2 / 文件日志 |
| `harness_batch_operation` | 多项目并发批量操作 |
| `harness_audit_log` | 审计日志查询 |
</details>

---

## 配置参考

### 插件级

| 字段 | 默认 | 说明 |
|---|---|---|
| `dataDir` | `~/.dsh-deploy-plugin` | 数据目录 |
| `sshTimeout` | `15` | SSH 连接超时（秒），跨公网建议 45 |
| `maxParallel` | `4` | 批量操作并发 |
| `dashboardEnabled` | `true` | 是否启动网页面板 |
| `dashboardPort` | `7317` | 面板起始端口，占用自动顺延 |
| `dashboardBind` | `127.0.0.1` | 面板监听地址 |

### 项目级（常用）

| 字段 | 默认 | 说明 |
|---|---|---|
| `codeSource` | — | `upload` 或 `git` |
| `localPath` / `repoUrl` / `branch` / `commit` | — | 源码位置，`commit` 为空取分支 HEAD |
| `remotePath` | — | 服务器部署根（绝对路径） |
| `buildOn` | `server` | `server` 或 `local`（本机沙箱构建） |
| `installCommand` / `buildCommand` | 空 | 可空；为空则跳过对应步骤 |
| `startCommand` / `stopCommand` / `restartCommand` | 空 | `serviceManager=shell` 时 start 必填 |
| `serviceManager` / `serviceName` / `services` | `shell` | systemd/pm2/shell；`services` 供状态与权限文档使用 |
| `port` | `80` | 健康检查与端口展示 |
| `healthCheck` | `http /api/health/health 200` | 可改 `tcp`、`command`、`none` |
| `env` | `{}` | 注入到 install/build/start 的环境变量，值加密存储 |
| `confirmAfterDeploy` | `true` | 成功后是否等人确认 |
| `generateScripts` / `scriptDir` | `true` / `<remotePath>/scripts` | 是否生成启停脚本 |
| `snapshotFiles` | `[]` | 抓进报告的服务器配置文件（绝对路径，最多 8 个） |
| `keepReleases` | `3` | 保留版本数 |
| `rollbackOnFailure` | `true` | 失败自动回滚 |

完整字段、命令示例与 HTTP API 见 [`docs/config-fields.md`](docs/config-fields.md) 与 [`docs/api-reference.md`](docs/api-reference.md)。

---

## 常见问题

**Q：必须装 Node.js 吗？**
不必须。插件只用 SSH + shell；`test_connection` 里 Node 缺失只是提示，不影响部署 Docker 化或纯静态的项目。

**Q：密码存在哪？安全吗？**
`store.json` 里用 AES-256-GCM 加密（密钥在 `.master.key`），工具返回值、面板、报告、日志都会脱敏。密码以明文形式只存在于内存与 SSH 握手。

**Q：部署失败会不会把线上搞挂？**
有上一版本时自动回滚（停旧 → 切回 → 起 → 健康检查）。首次部署失败本来就没有线上版本，会直接报 `failed`。

**Q：`releases` 越来越多占盘怎么办？**
`keepReleases` 控制保留数，默认 3；也可以 `harness_rollback` 之后手工清理。

**Q：面板打不开？**
`harness_dashboard` 看实际端口；默认只监听 127.0.0.1，跨机访问请显式改 `dashboardBind`（并自行评估安全）。

**Q：DSH 里看不到「部署」标签页？**
client 半需要**重启 DSH** 才加载；另外 `ui-sidebar-browser` 之类的能力在 Web profile 下可能被禁用，但不影响本插件的主面板。

---

## 安全

- 凭据只走 SSH 密码认证，加密落盘；工具返回值永不回显密码
- 命令执行前做危险模式校验（如 `rm -rf /`）
- 面板默认仅本机可见，所有响应 `no-store`
- 报告中环境变量只列键名与脱敏值，`SHOW GRANTS` 原文可追溯

---

## 开发

```bash
npm i -D typescript@5.8.3
node node_modules/typescript/bin/tsc -p tsconfig.build.json
```

- `src/engine.ts` 部署流水线；`src/ssh.ts` 连接与执行；`src/report.ts` 报告与权限文档；`src/scripts.ts` 启停脚本；`src/server.ts` 网页面板；`client.js` DSH 内页面
- 只用可擦除语法（禁 enum / 装饰器 / 构造函数参数属性）
- 改动 `client.js` 需要重启 DSH 才生效；改 `src/**` 需要重新编译并重装插件（同版本号重装会被拒，记得 bump version）

---

## License

MIT
