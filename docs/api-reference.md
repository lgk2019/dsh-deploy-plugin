# 工具接口定义（DeepSeek Harness 版）

插件通过 `ctx.tools.register(defineTool(...))` 注册 18 个工具，工具名前缀 `harness_`。

## 通用约定

- 每个工具返回规范对象：`{ ok: boolean, data: string, error?: string }`；`data` 是 JSON 字符串，便于模型阅读与程序解析。
- 预期失败抛出 `DeployError`（继承 `HarnessError`），携带稳定 code；code 包括 `DSH_DEPLOY_CONFIG`、`DSH_DEPLOY_NOT_FOUND`、`DSH_DEPLOY_VALIDATION`、`DSH_DEPLOY_CONNECTION`、`DSH_DEPLOY_COMMAND`、`DSH_DEPLOY_FAILED`、`DSH_DEPLOY_TIMEOUT`、`DSH_DEPLOY_PERMISSION_DENIED`。
- 所有返回与审计细节经脱敏处理，密码、Token、API Key 不会出现在 `data` 中。
- 远程调用遵守 `exec.signal`，调用方中止时会停止等待。

## 工具清单

| 工具 | 参数 | 返回要点 |
|---|---|---|
| `harness_deploy_status` | — | dataDir、crypto、servers/projects/releases 数量、maxParallel |
| `harness_configure_server` | `id, host, username, password, port?, timeout?, alias?, description?, tags?` | `success`、`server`（无密码字段）、`secretMode` |
| `harness_list_servers` | — | `servers[]`，密码字段不存在 |
| `harness_remove_server` | `serverId` | `removed` |
| `harness_test_connection` | `serverId` | `reachable`、`checks`(ssh/node/git/disk)、`duration` |
| `harness_save_project` | 见 `config-fields.md` | `success`、`project`（不含 env 值）、`envKeys`、`secretMode` |
| `harness_list_projects` | — | `projects[]`，env 值显示为 `<encrypted>` |
| `harness_get_project` | `projectId` | `project`、`envKeys`、`recentReleases` |
| `harness_remove_project` | `projectId` | `removed` |
| `harness_validate_config` | `projectId?`、`serverId?` | `valid`、`problems[]`、`checked` |
| `harness_deploy` | `projectId` | `success`、`releaseId`、`releasePath`、`previousRelease`、`steps[]`、`rollback`、`duration` |
| `harness_rollback` | `projectId`、`releaseId?` | `success`、`activeRelease`、`health`、`duration` |
| `harness_list_releases` | `projectId` | `releases[]`（status: building/active/failed/rolled_back） |
| `harness_service_control` | `projectId`、`action`(start\|stop\|restart\|status\|health) | `success`、`exitCode`、`detail` |
| `harness_read_logs` | `projectId`、`lines?`、`source?`(auto\|journal\|file\|pm2) | `logs`、`lines`、`source` |
| `harness_resource_overview` | `serverId?`、`projectId?` | `metrics`: host/uptime/cpu/memory/disk/port |
| `harness_batch_operation` | `operation`、`projectIds?`、`parallel?`、`continueOnError?` | `total`、`succeeded`、`failed`、`results[]` |
| `harness_audit_log` | `limit?`、`action?`、`target?` | `entries[]`、`generatedAt` |

## deploy 返回结构

```json
{
  "success": true,
  "projectId": "dsh-web",
  "releaseId": "20261203T120000-a1b2c3",
  "releasePath": "/opt/dsh/web/releases/20261203T120000-a1b2c3",
  "previousRelease": "20261202T090000-x9y8z7",
  "duration": 42.1,
  "steps": [
    { "step": "connect", "ok": true, "duration": 0.1, "output": "ssh session established", "error": "" },
    { "step": "preflight", "ok": true, "duration": 0.4, "output": "remote path writable; git available", "error": "" },
    { "step": "fetch", "ok": true, "duration": 3.2, "output": "checkout abc1234", "error": "" },
    { "step": "install", "ok": true, "duration": 20.5, "output": "...", "error": "" },
    { "step": "build", "ok": true, "duration": 8.1, "output": "...", "error": "" },
    { "step": "activate", "ok": true, "duration": 0.1, "output": "current -> release", "error": "" },
    { "step": "health", "ok": true, "duration": 5.2, "output": "attempt 1/7: HTTP 200", "error": "" }
  ]
}
```

失败时 `success=false`，`error` 为首个失败步骤原因，`rollback` 形如 `{ "attempted": true, "success": true, "detail": "health check passed" }`。

## 部署流程伪代码

```text
deploy(projectId):
  project, server = store.getProject / getServer
  releaseId = timestamp + random
  session = SSHSession(server)
  preflight()                              # 目录可写、git/node 可用、磁盘
  previous = readlink(current)
  if codeSource == git:
      clone --depth 1 --branch branch repo releasePath
  else:
      sftp.uploadDir(localPath, releasePath)
  run(preDeploy, cwd=workdir, env=env)
  run(installCommand, timeout=installTimeout)
  run(buildCommand, timeout=buildTimeout)
  run(postDeploy, cwd=workdir)
  stopOld(); ln -sfn releasePath current; start()
  healthCheck()                            # retries + 1 次
  if ok: prune(keepReleases), mark active
  else: switch back to previous, restart, health check, mark rolled_back
  audit(...)
```

## 模块接口（二次开发）

| 模块 | 导出 | 职责 |
|---|---|---|
| `src/index.ts` | `name`、`inject`、`Config`、`apply` | Cordis 插件入口 |
| `src/tools.ts` | `registerTools(ctx, store, engine)` | 注册 18 个工具 |
| `src/engine.ts` | `DeployEngine`：`status/testConnection/deploy/rollback/serviceControl/readLogs/resourceOverview/batch/runHealthCheck` | 部署与运维 |
| `src/store.ts` | `ConfigStore`：`saveServer/getServer/listServers/deleteServer`、`saveProject/...`、`saveRelease/listReleases`、`audit/readAudit` | 加密存储与审计 |
| `src/ssh.ts` | `SSHSession`：`connect/exec/execChecked/exists/readFile/writeFile/uploadDir/close` | SSH/SFTP，带超时与中止 |
| `src/crypto.ts` | `SecretBox`、`mask`、`redact` | AES-256-GCM 与脱敏 |
| `src/validator.ts` | `validateServer`、`validateProject`、`checkCommandSafety` | 字段与危险命令校验 |
| `src/errors.ts` | `DeployError`、`Codes` | 稳定错误码 |
