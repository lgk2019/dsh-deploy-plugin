# dsh-deploy-plugin

把本地代码部署到 Linux 服务器的 DSH 插件：一条命令完成上传、构建、切换版本、启动与健康检查，并留下可审计的部署报告、权限记录和启停脚本。

- 宿主：DeepSeek Harness（DSH）0.2.2 及以上，Node.js ≥ 22.19
- 连接方式：SSH 密码认证（密码加密存储，报告与日志里自动脱敏）
- 部署目标：自带的 systemd / pm2 / 自定义 shell 命令均可

---

## 功能一览

| 能力 | 说明 |
|---|---|
| 两种源码方式 | 上传本机代码（`upload`）或从 Git 仓库拉取（`git`）；两种都配了时会先问你用哪个 |
| 两种构建位置 | 服务器上构建（`buildOn=server`），或本机沙箱构建后只上传产物（`buildOn=local`） |
| 版本化目录 | `releases/<时间戳-id>` + `current` 软链切换，可回滚，可保留 N 个版本 |
| 部署确认门 | 部署成功后进入「待确认」，由你在面板点「确认部署完成」；未确认也允许继续操作 |
| 沙箱复用 | 本机构建沙箱可保留复用，下次构建不必重新装依赖 |
| 部署报告 | 每次部署生成 Markdown 报告：服务器信息、路径、命令、配置快照、环境变量键、部署后状态、步骤时间线 |
| 权限记录 | 单独一份系统级变更文档：端口、用户与 sudo、服务单元、文件权限、DB 授权（含 `SHOW GRANTS` 原文）、安装的软件包、可回收项 |
| 启停脚本 | 在服务器 `<remotePath>/scripts` 生成 `start.sh` / `stop.sh` / `restart.sh` / `status.sh` |
| 监控页面 | 网页面板 + DSH 内页面：任务进度、部署历史、报告与权限文档、项目与服务器清单 |
| 自动回滚 | 构建/启动/健康检查失败且存在上一版本时自动回滚 |

---

## 安装

在 DSH 里装：

```text
plugin_manager install_bundle(file:/绝对路径/dsh-deploy-plugin-<version>.tgz)
```

或从源码安装（git 安装不会跑构建，`lib/` 必须已提交）：

```text
plugin_manager install_bundle(target:github:lgk2019/dsh-deploy-plugin)
```

装完后重启 DSH，对话页面顶部的视图标签页里就会出现「部署」。插件数据默认在 `~/.dsh-deploy-plugin/`：

```
~/.dsh-deploy-plugin/
├── store.json          服务器与项目配置（密码与 env 值 AES-256-GCM 加密）
├── .master.key         主密钥（丢失则已存密码无法解密）
├── audit.jsonl         操作审计
├── progress/<release>.jsonl   每次部署的进度事件
└── reports/<project>/         部署报告与权限记录
```

---

## 快速开始

```text
# 1. 登记服务器（密码只进不出）
harness_configure_server  id=prod-01 host=192.168.1.10 username=deploy password=****** timeout=45
harness_test_connection   serverId=prod-01

# 2. 登记项目
harness_save_project      id=my-app name="My App" serverId=prod-01 \
                          codeSource=upload localPath=D:\code\my-app \
                          remotePath=/home/deploy/my-app port=8080 \
                          installCommand="..." buildCommand="..." \
                          startCommand="..." stopCommand="..." \
                          healthCheck={"enabled":true,"type":"http","path":"/health","expectedStatus":200}

# 3. 先看计划，再部署
harness_deploy_plan       projectId=my-app
harness_deploy            projectId=my-app

# 4. 看进度与产物
harness_deploy_progress   releaseId=20261203090510-a474-c
harness_deploy_report     projectId=my-app releaseId=20261203090510-a474-c
harness_deploy_permissions projectId=my-app releaseId=20261203090510-a474-c

# 5. 人确认（面板上点，或让 agent 调）
harness_confirm_deploy    projectId=my-app sandbox=keep
```

---

## 页面访问

面板有两个入口，看的是同一份数据。

### 1. DSH 内的「部署」视图（默认）

重启 DSH 后，**对话页面顶部的视图标签页**里会多出一个「部署」，与「对话 / 轨迹 / 上下文」并排（注册在 `conversation.view` 列表槽，`id=deploy`、`order=50`）。点这个标签页就切到部署视图，点回「对话」即可返回——既不占用左侧菜单栏，也不需要额外的按钮。

页面结构与下面第 2 种完全一致：顶部标题栏、6 个 KPI 卡片、7 个标签页。

### 2. 浏览器面板（独立 Web 页面）

插件启动时会在本机起一个只监听回环地址的 HTTP 服务：

```
http://127.0.0.1:7317
```

端口被占用时会自动往后找（最多 12 个）。用 `harness_dashboard` 可以拿到当前实际地址。

面板里每个页面右上角都有「**在浏览器打开**」按钮：优先用 DSH 内置浏览器（右侧边栏的 browser 标签页）打开，没有该能力时才退回系统浏览器。

### 面板包含什么

| 标签页 | 内容 |
|---|---|
| 概览 | 6 个 KPI（服务器 / 项目 / 版本记录 / 待确认 / 报告 / 权限文档）+ 待确认卡片（可直接点「确认部署完成」）+ 最近部署 |
| 部署历史 | 全量发布时间线：时间、项目、服务器、部署路径、端口、状态（已上线 / 待确认 / 已回滚 / 失败）、版本号 |
| 任务进度 | 每次部署的步骤时间线 + 实时日志（2.5 秒轮询） |
| 部署报告 | 文档表：**文档名称**（取自 Markdown 标题）、时间、项目、版本、大小、查看 / 原文；右侧渲染 Markdown |
| 权限文档 | 同上，列出权限与系统变更记录 |
| 项目 | 每个项目的配置摘要：源码方式、构建位置、部署路径、端口、服务单元、健康检查、保留版本、环境变量键名 |
| 服务器 | 已登记的 SSH 目标 |

> 「查看」在面板内渲染 Markdown；「原文」直接打开 `.md` 文件，方便复制或转存。

---

## 工具清单（26 个）

**服务器** `harness_configure_server`、`harness_test_connection`、`harness_list_servers`、`harness_remove_server`

**项目** `harness_save_project`、`harness_validate_config`、`harness_list_projects`、`harness_get_project`、`harness_remove_project`

**部署** `harness_deploy_plan`、`harness_deploy`、`harness_rollback`、`harness_list_releases`、`harness_batch_operation`

**确认** `harness_confirm_deploy`、`harness_pending_confirmations`

**进度与报告** `harness_deploy_progress`、`harness_deploy_report`、`harness_deploy_permissions`、`harness_deploy_history`

**运维** `harness_service_control`、`harness_read_logs`、`harness_resource_overview`

**面板与审计** `harness_dashboard`、`harness_audit_log`、`harness_deploy_status`

所有工具返回统一结构：`{"ok": true, "data": "<JSON 字符串>", "error": ""}`。

---

## 部署流水线

```
connect → preflight → fetch → pre_deploy? → install → build? → post_deploy?
        → stop_old? → activate(current 软链) → start → health → facts → scripts → prune
        → 报告 + 权限记录 → 待确认
```

- `install` / `build` 在 `cwd = releasePath` 下执行；`buildOn=local` 时这两步改在本机沙箱里跑，服务器上只解包产物。
- `post_deploy` 与构建位置无关，始终在切换 `current` 之前执行（写配置、装 nginx 站点、建 systemd unit 都放这里）。
- `start` / `stop` **不注入** 项目环境变量，也不在 `runDir` 下执行，所以命令里要自己 `cd`。
- 健康检查从服务器本机发起：`http://127.0.0.1:<port><path>`。
- 新版本上线后，同项目其它仍处于「待确认」的旧记录会被自动标记为 `active`（`supersededBy` 指向上位版本），不会在面板里越积越多。

---

## 交付物

部署成功后，服务器上会有：

```
<remotePath>/
├── releases/<release-id>/      代码与产物
├── current -> releases/...     当前版本
├── shared/                     跨版本共享（venv、日志、配置等，视项目而定）
├── scripts/
│   ├── start.sh  stop.sh  restart.sh  status.sh
└── reports/
    ├── <release-id>.md                 部署报告
    └── <release-id>-permissions.md     权限与系统变更记录
```

`status.sh` 会打印：服务单元状态、端口监听、`current` 指向、健康检查结果。这些脚本可以直接 `bash scripts/status.sh` 用，也可以接进监控。

---

## 配置字段

插件级（DSH 配置）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `dataDir` | `~/.dsh-deploy-plugin` | 数据目录 |
| `sshTimeout` | `15` | SSH 连接超时（秒） |
| `maxParallel` | `4` | 批量操作并发 |
| `dashboardEnabled` | `true` | 是否启动本地面板 |
| `dashboardPort` | `7317` | 面板起始端口 |
| `dashboardBind` | `127.0.0.1` | 面板监听地址 |

项目级常用字段：`codeSource`、`repoUrl`/`localPath`、`remotePath`、`runDir`、`installCommand`、`buildCommand`、`startCommand`、`stopCommand`、`restartCommand`、`serviceManager`、`serviceName`、`services`、`port`、`env`、`healthCheck`、`preDeployCommand`、`postDeployCommand`、`snapshotFiles`、`buildOn`、`sandboxExcludes`、`reportUpload`、`confirmAfterDeploy`、`generateScripts`、`scriptDir`、`keepReleases`、`rollbackOnFailure`、各步骤超时。

完整字段说明见 [`docs/config-fields.md`](docs/config-fields.md)，工具与 HTTP API 见 [`docs/api-reference.md`](docs/api-reference.md)。

---

## 面板 HTTP API

只监听回环地址，页面的数据都从这里来；也可以自己脚本化调用。

| 方法与路径 | 说明 |
|---|---|
| `GET /` | 面板页面 |
| `GET /api/health` | 面板存活 |
| `GET /api/state` | 概览 + 服务器 + 项目 + 历史 + 任务 + 报告（环境变量只返回键名） |
| `GET /api/history?limit=` | 部署历史 |
| `GET /api/jobs?limit=` | 最近任务 |
| `GET /api/jobs/<releaseId>` | 单次任务的步骤与日志 |
| `GET /api/reports?projectId=` | 报告 / 权限文档列表（含 `title`、`kind`、`size`） |
| `GET /api/reports/<projectId>/<releaseId>?format=md` | 报告原文 |
| `GET /api/permissions/<projectId>/<releaseId>?format=md` | 权限记录原文 |
| `POST /api/confirm` | `{projectId, releaseId, sandbox}` 确认部署并处置沙箱 |

---

## 安全说明

- 服务器密码与 `env` 值用 AES-256-GCM 加密后落盘（`enc:v1:<iv>.<tag>.<ct>`），密钥是 `dataDir/.master.key`。
- 报告、面板、日志里出现的密码与环境变量值会被替换为 `******`；`/api/state` 只返回环境变量的**键名**。
- 工具调用会写审计日志（`audit.jsonl`）。
- 面板默认只绑定 `127.0.0.1`，不要改成 `0.0.0.0` 暴露到公网。
- 部署命令会做危险命令校验（例如拒绝 `rm -rf /`）。

---

## 开发

```bash
npm install            # 或复用已装依赖
npx tsc -p tsconfig.build.json     # 产出 lib/
```

源码结构：

```
src/
├── index.ts       Cordis 入口：配置、加载 store、注册工具与面板
├── engine.ts      部署引擎（流水线、回滚、确认、报告）
├── ssh.ts         SSH 会话封装（连接、执行、上传、日志流）
├── store.ts       配置与审计持久化
├── crypto.ts      敏感字段加解密
├── progress.ts    进度事件账本
├── report.ts      部署报告与权限记录
├── scripts.ts     启停脚本生成
├── server.ts      本地面板（HTTP + 页面）
├── tools.ts       26 个工具定义
├── types.ts       类型与默认值
├── validator.ts   配置与命令校验
└── errors.ts      错误码
client.js          DSH 内嵌页面（对话顶部的「部署」视图标签页）
```

改完 `src/` 记得重新 `tsc` 并把 `lib/` 一起提交；改动 `client.js` 需要重启 DSH 才会加载。

---

## 已知限制

- 只支持 SSH **密码**认证，不支持私钥与跳板机。
- `sudo` 需要免密或通过环境变量提供密码（插件会把它写进服务器的临时文件后删除）。
- 面板只监听回环地址；不支持多用户与登录鉴权。
- 本机构建沙箱不会自动安装 Node / Python 运行时，需要本机已具备。
- DSH 内嵌页面改动后必须重启 DSH 才生效；独立面板刷新即可。

---

## License

MIT
