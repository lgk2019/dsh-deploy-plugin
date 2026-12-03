# 工具接口定义（DeepSeek Harness 版）

插件通过 `ctx.tools.register(defineTool(...))` 注册 26 个工具，工具名前缀 `harness_`。

## 通用约定

- 每个工具返回规范对象：`{ ok: boolean, data: string, error?: string }`；`data` 是 JSON 字符串，便于模型阅读与程序解析。
- 预期失败抛出 `DeployError`（继承 `HarnessError`），携带稳定 code；code 包括 `DSH_DEPLOY_CONFIG`、`DSH_DEPLOY_NOT_FOUND`、`DSH_DEPLOY_VALIDATION`、`DSH_DEPLOY_CONNECTION`、`DSH_DEPLOY_COMMAND`、`DSH_DEPLOY_FAILED`、`DSH_DEPLOY_TIMEOUT`、`DSH_DEPLOY_PERMISSION_DENIED`。
- 所有返回与审计细节经脱敏处理，密码、Token、API Key 不会出现在 `data` 中；项目 `env` 只以 `envKeys` 形式外泄。
- 远程调用遵守 `exec.signal`，调用方中止时会停止等待。

## 工具清单

| 工具 | 参数 | 返回要点 |
|---|---|---|
| `harness_deploy_status` | — | dataDir、crypto、servers/projects/releases 数量、maxParallel |
| `harness_dashboard` | — | `enabled`、`started`、`url`、`port`、`error`、`endpoints[]` |
| `harness_configure_server` | `id, host, username, password, port?, timeout?, alias?, description?, tags?` | `success`、`server`（无密码字段）、`secretMode` |
| `harness_list_servers` | — | `servers[]`，密码字段不存在 |
| `harness_remove_server` | `serverId` | `removed` |
| `harness_test_connection` | `serverId` | `reachable`、`checks`(ssh/node/git/disk)、`duration` |
| `harness_save_project` | 见 `config-fields.md` | `success`、`project`（不含 env 值）、`envKeys`、`secretMode` |
| `harness_list_projects` | — | `projects[]`，env 值显示为 `<encrypted>` |
| `harness_get_project` | `projectId` | `project`、`envKeys`、`recentReleases` |
| `harness_remove_project` | `projectId` | `removed` |
| `harness_validate_config` | `projectId?`、`serverId?` | `valid`、`problems[]`、`checked` |
| `harness_deploy_plan` | `projectId` | `options[]`、`needsChoice`、`defaultMode`、`buildOn`、`healthCheck`、`questions[]`、`notes[]`、`next` |
| `harness_deploy` | `projectId`、`mode?`(upload\|git) | `success`、`releaseId`、`releasePath`、`mode`、`buildOn`、`status`、`reportPath`、`previousRelease`、`steps[]`、`rollback`、`duration` |
| `harness_deploy_progress` | `releaseId?`、`limit?` | 有 `releaseId`：`events[]`、`summary`；否则 `jobs[]` |
| `harness_deploy_report` | `projectId`、`releaseId` | `markdown`、`projectId`、`releaseId` |
| `harness_deploy_permissions` | `projectId`、`releaseId` | `markdown`（权限与系统变更记录）、`path` |
| `harness_confirm_deploy` | `projectId`、`releaseId?`、`sandbox?`(keep\|remove\|'') | `confirmed`、`status`、`confirmedAt`、`sandboxPath`、`sandboxDecision`、`notes[]`、`question` |
| `harness_pending_confirmations` | — | `pending[]`（projectId/releaseId/createdAt/sandboxPath/reportPath） |
| `harness_deploy_history` | `limit?` | `items[]`（每次部署的项目/服务器/路径/端口/服务/状态/确认时间/报告与脚本路径）、`projects[]`、`servers[]`、`awaitingConfirm` |
| `harness_rollback` | `projectId`、`releaseId?` | `success`、`activeRelease`、`health`、`duration` |
| `harness_list_releases` | `projectId` | `releases[]`（status: building/awaiting_confirm/active/failed/rolled_back） |
| `harness_service_control` | `projectId`、`action`(start\|stop\|restart\|status\|health) | `success`、`exitCode`、`detail` |
| `harness_read_logs` | `projectId`、`lines?`、`source?`(auto\|journal\|file\|pm2) | `logs`、`lines`、`source` |
| `harness_resource_overview` | `serverId?`、`projectId?` | `metrics`: host/uptime/cpu/memory/disk/port |
| `harness_batch_operation` | `operation`、`projectIds?`、`parallel?`、`continueOnError?` | `total`、`succeeded`、`failed`、`results[]` |
| `harness_audit_log` | `limit?`、`action?`、`target?` | `entries[]`、`generatedAt` |

## deploy_plan 返回结构

```json
{
  "projectId": "dsh-web",
  "options": [
    { "mode": "upload", "available": true, "label": "上传本机代码", "detail": "C:/work/web", "recommended": true },
    { "mode": "git", "available": true, "label": "从远程仓库拉取", "detail": "https://… · main", "recommended": false }
  ],
  "defaultMode": "upload",
  "needsChoice": true,
  "buildOn": "local",
  "buildLocation": "本机沙箱（上传产物，服务器不再构建）",
  "healthCheck": { "type": "http", "path": "/" },
  "questions": ["本次部署使用哪种源码方式？可选：upload（上传本机代码） / git（从远程仓库拉取）"],
  "notes": [],
  "next": "确认后调用 harness_deploy(projectId, mode)"
}
```

`needsChoice=true` 时，`harness_deploy` 不带 `mode` 会抛 `DSH_DEPLOY_VALIDATION` 并在 `details.options` 里给出候选，避免误选。

## deploy 返回结构

```json
{
  "success": true,
  "projectId": "dsh-web",
  "releaseId": "20261203120000-a1b2c3",
  "releasePath": "/opt/dsh/web/releases/20261203120000-a1b2c3",
  "mode": "upload",
  "buildOn": "local",
  "status": "awaiting_confirm",
  "reportPath": "C:/Users/me/.dsh-deploy-plugin/reports/dsh-web/20261203120000-a1b2c3.md",
  "permissionsPath": "C:/Users/me/.dsh-deploy-plugin/reports/dsh-web/20261203120000-a1b2c3-permissions.md",
  "scriptsPath": "/opt/dsh/web/scripts",
  "sandboxPath": "C:/Users/me/AppData/Local/Temp/dsh-deploy-sandbox/20261203120000-a1b2c3",
  "awaitingConfirm": true,
  "next": "部署已就绪，等待确认：调用 harness_confirm_deploy(...) 或在面板点击“确认部署完成”",
  "previousRelease": "20261202090000-x9y8z7",
  "duration": 42.1,
  "steps": [
    { "step": "connect", "ok": true, "duration": 0.1, "output": "ssh session established", "error": "" },
    { "step": "preflight", "ok": true, "duration": 0.4, "output": "remote path writable", "error": "" },
    { "step": "sandbox", "ok": true, "duration": 0.2, "output": "copied 128 entries", "error": "" },
    { "step": "install", "ok": true, "duration": 40.5, "output": "...", "error": "" },
    { "step": "build", "ok": true, "duration": 71.2, "output": "...", "error": "" },
    { "step": "upload", "ok": true, "duration": 3.4, "output": "artifact copied", "error": "" },
    { "step": "activate", "ok": true, "duration": 0.1, "output": "current -> release", "error": "" },
    { "step": "health", "ok": true, "duration": 5.2, "output": "attempt 1/25: HTTP 200", "error": "" },
    { "step": "facts", "ok": true, "duration": 1.1, "output": "hostname/disk/services 采集完成", "error": "" },
    { "step": "scripts", "ok": true, "duration": 0.3, "output": "4 个脚本已写入 /opt/dsh/web/scripts", "error": "" }
  ]
}
```

失败时 `success=false`、`status` 为 `failed` 或 `rolled_back`，`error` 为首个失败步骤原因，`rollback` 形如 `{ "attempted": true, "success": true, "detail": "health check passed" }`。

## 部署流程伪代码

```text
deploy(projectId, { mode }):
  project, server = store.getProject / getServer
  mode = resolveMode(project, mode)        # 两种来源并存且未传 mode → 抛 DSH_DEPLOY_VALIDATION
  releaseId = timestamp + random
  saveRelease(status = building)           # 先落盘，崩溃也留痕
  session = SSHSession(server)
  preflight()
  previous = readlink(current)
  if buildOn == local:
      sandbox = createSandbox(releaseId)
      copyTree(localPath) | git clone          # 沙箱准备
      runLocal(installCommand); runLocal(buildCommand)
      uploadDir(sandbox, releasePath, excludes = 仅去 VCS/依赖噪音)
  else if mode == git:
      clone --depth 1 --branch branch repo releasePath
  else:
      sftp.uploadDir(localPath, releasePath)
  if buildOn == server:
      run(installCommand, timeout=installTimeout)
      run(buildCommand, timeout=buildTimeout)
      run(postDeploy)
  stopOld(); ln -sfn releasePath current; start()
  healthCheck()
  facts = parseFacts(run(factsCommand))          # 主机/磁盘/监听端口/服务状态/DB 授权
  scripts = renderScripts(project) → <scriptDir>/start.sh|stop.sh|restart.sh|status.sh (0755)
  report   = renderReport(...)      → <dataDir>/reports/<projectId>/<releaseId>.md
  perms    = renderPermissions(...) → <dataDir>/reports/<projectId>/<releaseId>-permissions.md
  if reportUpload: 上传 report 与 perms → <remotePath>/reports/
  if ok: prune(keepReleases)
        status = confirmAfterDeploy ? 'awaiting_confirm' : 'active'
        # 确认后由 confirmRelease(...) 转 active，并记录沙箱保留/清除
  else: switch back to previous, restart, health check, mark rolled_back
  progress.done(...); audit(...)
```

## 面板 HTTP API

面板只监听 `dashboardBind`（默认 `127.0.0.1`），只读，全部 GET：

| 路由 | 返回 |
|---|---|
| `GET /` | 自包含 HTML 面板（深色主题，2s 轮询） |
| `GET /api/health` | `{ ok: true, uptime }` |
| `GET /api/state` | `overview`(servers/projects/releases/awaitingConfirm/reports/permissions)、`servers[]`、`projects[]`（含 `envKeys`，无值）、`history[]`、`jobs[]`、`reports[]`、`dataDir`、`generatedAt` |
| `GET /api/history?limit=` | `items[]`（每次部署的完整信息）、`releases`、`awaitingConfirm` |
| `GET /api/status` | store 快照 + 面板自身地址 |
| `GET /api/jobs?limit=` | `{ jobs[] }` |
| `GET /api/jobs/<releaseId>` | `{ releaseId, events[], summary }`；未知 release 返回 404 |
| `GET /api/reports?projectId=` | `{ reports[] }`，每项含 `title`（Markdown 首行标题）与 `kind`（`report` / `permissions`） |
| `GET /api/reports/<projectId>/<releaseId>` | `{ projectId, releaseId, markdown }`；`?format=md` 返回纯文本 |
| `GET /api/permissions/<projectId>/<releaseId>` | 同上，但返回权限与系统变更记录；不存在时 404 |
| `POST /api/confirm` | body `{ projectId, releaseId?, sandbox? }`（`sandbox`: `keep`/`remove`/`''`）→ 确认部署并处置沙箱 |

`client.js` 在 DSH Web GUI 里注册一个会话视图标签页：`ctx.slots.register({ name: 'conversation.view', id: 'deploy', order: 50, label: () => '部署', locale: 'dsh-deploy-plugin' }, View)`，因此它和「对话 / 轨迹 / 上下文」出现在同一排，点击即切换视图（宿主按 `id` 当 tab key、按 `order` 排序）。页面读同一套 API，可通过 `localStorage['dsh-deploy-dashboard']` 改基地址。页面上的「在浏览器打开」优先调用 `ctx.sidebarRight.openTab('browser', { params: { url } })` 在 DSH 内置浏览器里打开；该服务不可用（例如 Web profile 未启用 `@deepseek-ai/dsh-client-ui-sidebar-browser`）时回退到系统浏览器新窗口。

## 模块接口（二次开发）

| 模块 | 导出 | 职责 |
|---|---|---|
| `src/index.ts` | `name`、`inject`、`Config`、`apply` | Cordis 插件入口，启动面板 |
| `src/tools.ts` | `registerTools(ctx, store, engine, dashboard?)` | 注册 26 个工具 |
| `src/engine.ts` | `DeployEngine`：`status/testConnection/deployPlan/deploy/confirmRelease/pendingConfirmations/history/permissionsOf/progressOf/progressRecent/reportOf/rollback/serviceControl/readLogs/resourceOverview/batch/runHealthCheck` | 部署与运维 |
| `src/local.ts` | `runLocal`、`createSandbox`、`copyTree`、`removeSandbox`、`ARTIFACT_EXCLUDES` | 本机打包沙箱 |
| `src/progress.ts` | `ProgressLedger`：`append/read/list/summarize/recent` | 进度账本（JSONL） |
| `src/report.ts` | `renderReport`、`renderPermissions`、`factsCommand`、`parseFacts`、`redactText`、`ReportStore`：`save/read/list/savePermissions/readPermissions` | 部署报告、权限记录、部署后事实采集 |
| `src/scripts.ts` | `renderScripts`、`scriptDir` | 启动/停止/重启/状态脚本 |
| `src/server.ts` | `Dashboard`：`start/stop/current` | 本地面板 HTTP 服务（含确认接口） |
| `src/store.ts` | `ConfigStore`：`saveServer/getServer/listServers/deleteServer`、`saveProject/...`、`saveRelease/listReleases`、`audit/readAudit` | 加密存储与审计 |
| `src/ssh.ts` | `SSHSession`：`connect/exec/execChecked/exists/readFile/writeFile/uploadDir/close` | SSH/SFTP，带超时、中止与流式日志 |
| `src/crypto.ts` | `SecretBox`、`mask`、`redact` | AES-256-GCM 与脱敏 |
| `src/validator.ts` | `validateServer`、`validateProject`、`checkCommandSafety` | 字段与危险命令校验 |
| `src/errors.ts` | `DeployError`、`Codes` | 稳定错误码 |
