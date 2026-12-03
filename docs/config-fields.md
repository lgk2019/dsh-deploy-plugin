# 配置字段说明（DeepSeek Harness 版）

配置保存在 `dataDir/store.json`，其中 `server.password` 与 `project.env` 的值加密存储；对外展示一律脱敏。

## 插件级配置（cordis.yml 的 config）

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `dataDir` | string | `~/.dsh-deploy-plugin` | 加密配置库、密钥、进度账本、报告与审计日志目录 |
| `sshTimeout` | integer | 15 | SSH 连接超时秒数，1–300 |
| `maxParallel` | integer | 4 | 批量操作并发上限，1–10 |
| `dashboardEnabled` | boolean | true | 是否启动本地面板 HTTP 服务 |
| `dashboardPort` | integer | 7317 | 面板起始端口，1024–65535；被占用时向后顺延最多 12 个端口 |
| `dashboardBind` | string | `127.0.0.1` | 面板监听地址；改为 `0.0.0.0` 前请确认网络边界 |

## 服务器（`harness_configure_server`）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `id` | string | 是 | — | 唯一标识，正则 `^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$` |
| `host` | string | 是 | — | IP 或域名 |
| `port` | integer | 否 | 22 | SSH 端口，1–65535 |
| `username` | string | 是 | — | SSH 账号，需有部署目录写权限 |
| `password` | string | 是 | — | SSH 密码；AES-256-GCM 加密，不回显 |
| `timeout` | integer | 否 | 15 | 连接超时秒数，1–300 |
| `alias` | string | 否 | `""` | 显示别名 |
| `description` | string | 否 | `""` | 备注 |
| `tags` | string[] | 否 | `[]` | 标签 |

## 项目（`harness_save_project`）

| 字段 | 类型 | 必填 | 默认 | 说明 |
|---|---|---|---|---|
| `id` | string | 是 | — | 项目唯一标识 |
| `name` | string | 是 | — | 显示名称，≤80 字符 |
| `serverId` | string | 是 | — | 必须引用已存在的服务器 |
| `codeSource` | `git`\|`upload` | 否 | `git` | Git 拉取或本地目录上传；与 `mode` 参数配合决定单次部署方式 |
| `repoUrl` | string | git 时必填 | `""` | Git 仓库地址 |
| `branch` | string | 否 | `main` | 分支或标签 |
| `commit` | string | 否 | `""` | 固定提交号；留空取分支 HEAD |
| `localPath` | string | upload 时必填 | `""` | 本机目录 |
| `remotePath` | string | 是 | — | 服务器部署根目录，绝对路径且至少两级 |
| `runDir` | string | 否 | `""` | 运行目录；相对路径按 release 目录解析 |
| `installCommand` | string | 否 | `pnpm install` | 安装依赖命令 |
| `buildCommand` | string | 否 | `pnpm run build` | 构建命令；留空跳过 |
| `startCommand` | string | shell 时必填 | `""` | 启动命令 |
| `stopCommand` | string | shell 时必填 | `""` | 停止命令 |
| `restartCommand` | string | shell 时必填 | `""` | 重启命令 |
| `serviceManager` | `shell`\|`systemd`\|`pm2`\|`none` | 否 | `shell` | 服务管理方式 |
| `serviceName` | string | systemd/pm2 时必填 | `""` | 单元名或进程名 |
| `useSudo` | boolean | 否 | `false` | 服务命令前缀 `sudo -n` |
| `port` | integer | 否 | 0 | 服务端口；0 表示不做端口检查 |
| `env` | object | 否 | `{}` | 环境变量；值加密存储并注入部署命令 |
| `healthCheck` | object | 否 | 见下 | 健康检查配置 |
| `preDeployCommand` | string | 否 | `""` | 拉取后、安装前执行 |
| `postDeployCommand` | string | 否 | `""` | 构建后、切换前执行 |
| `keepReleases` | integer | 否 | 5 | 保留历史版本数，1–50 |
| `stepTimeout` | integer | 否 | 300 | 普通步骤超时秒数 |
| `installTimeout` | integer | 否 | 600 | 安装超时秒数 |
| `buildTimeout` | integer | 否 | 600 | 构建超时秒数 |
| `healthTimeout` | integer | 否 | 60 | 健康检查预算秒数 |
| `rollbackOnFailure` | boolean | 否 | `true` | 失败时自动回滚 |
| `buildOn` | `server`\|`local` | 否 | `server` | 在哪构建：服务器上跑命令，或本机沙箱构建后只上传产物 |
| `sandboxExcludes` | string[] | 否 | `[]` | 本机沙箱复制时额外排除的路径/文件名（支持 `*` 通配） |
| `reportUpload` | boolean | 否 | `true` | 是否把部署报告与权限记录额外上传到 `<remotePath>/reports/` |
| `services` | string[] | 否 | `[]` | 由本插件管理的 systemd 单元/进程名列表；用于状态采集与脚本生成（空则回退到 `serviceName`） |
| `confirmAfterDeploy` | boolean | 否 | `true` | 部署成功后是否进入 `awaiting_confirm`，等待人工点"确认部署完成" |
| `generateScripts` | boolean | 否 | `true` | 是否在服务器生成 `start.sh/stop.sh/restart.sh/status.sh` |
| `scriptDir` | string | 否 | `""` | 脚本输出目录；空则 `<remotePath>/scripts`，相对路径按 `remotePath` 解析 |
| `snapshotFiles` | string[] | 否 | `[]` | 部署完成后读取并写入报告的配置文件（最多 8 个，单个 30KB，内容按 env 脱敏） |
| `description` | string | 否 | `""` | 备注 |
| `tags` | string[] | 否 | `[]` | 标签 |
| `enabled` | boolean | 否 | `true` | 是否纳入批量操作 |

### healthCheck 子字段

| 字段 | 类型 | 默认 | 说明 |
|---|---|---|---|
| `enabled` | boolean | `true` | 为 false 跳过检查 |
| `type` | `http`\|`command`\|`tcp`\|`none` | `http` | 检查方式 |
| `path` | string | `/` | http 路径；也支持完整 URL |
| `method` | string | `GET` | http 方法 |
| `expectedStatus` | integer | 200 | 期望状态码 |
| `timeout` | integer | 5 | 单次超时秒数 |
| `retries` | integer | 6 | 重试次数（总尝试次数 = retries + 1） |
| `interval` | integer | 5 | 重试间隔秒数 |
| `command` | string | `""` | `type=command` 时在目标机执行的命令 |

## 部署方式（`mode` 参数）

`harness_deploy` 接受 `mode: "upload" | "git"`：

- 项目只配了 `localPath` → 默认 `upload`。
- 项目只配了 `repoUrl` → 默认 `git`。
- 两者都配 → 必须显式传 `mode`；否则抛 `DSH_DEPLOY_VALIDATION`，先调 `harness_deploy_plan` 拿候选。

`buildOn` 与 `mode` 正交：`mode` 决定源码从哪来，`buildOn` 决定命令在哪跑。

`buildOn=local` 时，若上一次部署选择了"保留沙箱"，本次会复用同一沙箱目录（`<tmp>/dsh-deploy-sandbox/<releaseId>` 的父目录）来跳过重复安装依赖。

## 部署确认与沙箱处置

`confirmAfterDeploy=true`（默认）时，部署成功且健康检查通过后 release 状态为 `awaiting_confirm`：

- 面板"概览 → 待确认"卡片点击"确认部署完成"，或调用 `harness_confirm_deploy`；
- 确认时会问沙箱如何处理：`keep` 保留供下次构建复用，`remove` 立即删除；`buildOn=server` 的项目没有沙箱，只做确认；
- 未确认不阻塞后续操作（可继续部署/运维），历史里会显示确认时间。

## 部署目录约定

```
<remotePath>/
├── current -> releases/<release_id>         # 生效版本软链
├── releases/<release_id>/                   # 不可变版本目录
├── scripts/start.sh|stop.sh|restart.sh|status.sh   # generateScripts=true 时生成（0755）
└── reports/
    ├── <release_id>.md                      # 部署报告
    └── <release_id>-permissions.md          # 权限与系统变更记录
```

## DeepSeek Harness 预设

```json
{
  "id": "dsh-web",
  "name": "DeepSeek Harness Web",
  "serverId": "prod-01",
  "codeSource": "git",
  "repoUrl": "https://github.com/deepseek-ai/deepseek-harness.git",
  "branch": "main",
  "remotePath": "/opt/deepseek-harness",
  "installCommand": "corepack enable && pnpm install",
  "buildCommand": "pnpm run build",
  "startCommand": "pnpm dsh web --host 0.0.0.0",
  "stopCommand": "pkill -f 'dsh web' || true",
  "restartCommand": "echo restart via shell",
  "serviceManager": "shell",
  "port": 3080,
  "healthCheck": { "type": "http", "path": "/", "expectedStatus": 200 },
  "keepReleases": 5,
  "rollbackOnFailure": true
}
```

## 命令安全策略

保存项目时会拒绝以下模式：`rm -rf /`、`mkfs`、`dd if=`、`shutdown/reboot/halt`、`chmod -R 777 /`。部署引擎内部的删除操作仅作用于校验过的 `releases/<release_id>` 子目录。
