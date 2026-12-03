# dsh-deploy-plugin

一个面�?**DeepSeek Harness** 的插件：�?Harness 会话里配置目标服务器，然后用自然语言完成多项目的一键部署、失败回滚和日常运维�?
> 这是运行�?Harness 进程内的 Cordis / TypeScript 插件。它�?WorkBuddy 的同�?MCP 插件是两套独立实现，互不依赖、互不影响�?
## 版本状�?
| 项目 | �?|
| --- | --- |
| Git 版本标签 | **`v1.2.3`**（当前版本） |
| 包版本（`package.json` / 市场索引�?| `1.2.3` |
| 适用 DSH | `0.2.2-rc.5` �?`0.2.3-alpha.x` 系列（`>=0.2.2-rc.5 <0.3.0 \|\| >=0.2.3-alpha.3 <0.3.0`�?|
| 许可�?| MIT |

早期�?`1.0.0` �?`engines.dsh` 门槛设置过高（`>=0.2.3-alpha.3`），�?DSH `0.2.2-rc.5` 上会被拒绝安装。`1.0.1` 放开了兼容区间并对齐 rc.5 的共享依赖版本，经实测可正常安装使用；`v1.0.0` 标签即标记这一第一个可用版本，便于锁定安装�?
## 功能

- **服务器管�?*：配�?SSH 目标机，测试连接、主机指纹、Node / Git 运行时与磁盘空间
- **多项目管�?*：代码来源支�?Git 克隆/拉取与本地目�?SFTP 上传；可配置运行目录、安�?构建/启停命令、服务端口、环境变量、健康检�?- **一键部�?*：预检 �?拉取代码 �?安装依赖 �?构建 �?切换 `current` 软链 �?启动 �?健康检�?�?清理旧版本；任何一步失败自动回滚到上一版本
- **部署确认**：部署成功后 release 进入 `awaiting_confirm`，由操作者在面板�?确认部署完成"并决定沙箱保留还是清除，确认后才转为 `active`
- **交付�?*：部署完成自动生成部署报告、独立的权限与系统变更记录、以及可直接执行�?`start.sh` / `stop.sh` / `restart.sh` / `status.sh`
- **日常运维**：启�?停止/重启、状态、日志、健康检查、资源概览、批量操�?- **安全**：密码与环境变量 AES-256-GCM 加密落盘、输出脱敏、危险命令拦截、审计日志、超时与调用方中止信�?
## 环境要求

- DeepSeek Harness `0.2.2-rc.5` �?`0.2.3-alpha.x`�?.3.0 及以上不在支持范围）
- Node.js `^22.19.0` �?`>=24`
- 目标服务器开�?SSH 密码登录；systemd / pm2 模式还需相应权限

## 安装

### 方式 A：从 GitHub 安装（推荐）

仓库包含编译产物 `lib/`，git 安装**无需构建授权**�?
```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin
```

如需锁定到第一个可用版本标签，避免后续推送改变运行内容：

```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin#v1.0.0
```

也可锁定到市场索引里固定的具体提交，提交 SHA �?[`site/index.json`](site/index.json) �?`plugins[0].versions[0].source.commit`�?
```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin#<commit-sha>
```

安装后用 `dsh --profile <name> --dump-config` 确认出现 `# == dsh-deploy-plugin` 层，再启�?Harness�?
### 方式 B：从插件市场发现页安�?
�?Harness 插件页打开**实验性插�?�?自定义插件索�?*，进�?*发现** �?**添加索引�?*，填入：

```
https://raw.githubusercontent.com/lgk2019/dsh-deploy-plugin/main/site/index.json
```

找到 **Harness Deploy Kit** 后确认安装。索引里的版本来源已锁定到具�?commit，并用官�?`@deepseek-ai/dsh-plugin-market-index` 校验器验证通过�?
### 方式 C：本地源�?/ `--patch` 加载（开发调试）

1. 安装依赖�?
   ```sh
   cd dsh-deploy-plugin
   npm install
   ```

2. `cordis.yml` 已使用相对路径，无需按机器修改：

   ```yaml
   - insert:
       - id: dsh-deploy-plugin
         name: './src/index.ts'            # 相对 cordis.yml 所在目录解�?         config:
           dataDir: '~/.dsh-deploy-plugin' # ~ 展开�?HOME / USERPROFILE
           sshTimeout: 15
           maxParallel: 4
   ```

3. 从已构建好的 Harness 源码仓库启动，并挂载该补丁：

   ```sh
   pnpm dsh web --patch ./path/to/dsh-deploy-plugin/cordis.yml
   ```

   打开 `http://127.0.0.1:3080`，在会话里说“列出部署工具”即可验证�?
> `insert` 中的 `./` 相对路径�?Harness 相对补丁文件解析并转�?file URL；`--patch` 参数本身是相对当前工作目录的普通文件路径。插件目录搬家后无需�?`cordis.yml`�?
## 配置

插件级配置：

| 字段 | 说明 | 默认�?|
| --- | --- | --- |
| `dataDir` | 加密配置库、进度账本、部署报告与审计日志目录 | `~/.dsh-deploy-plugin` |
| `sshTimeout` | SSH 连接超时秒数�?�?00�?| `15` |
| `maxParallel` | 批量操作并发上限�?�?0�?| `4` |
| `dashboardEnabled` | 是否启动本地面板 HTTP 服务 | `true` |
| `dashboardPort` | 面板起始端口�?024�?5535，被占用时向后顺延） | `7317` |
| `dashboardBind` | 面板监听地址 | `127.0.0.1` |

服务器与项目字段�?[`docs/config-fields.md`](docs/config-fields.md)；工具参数与返回结构�?[`docs/api-reference.md`](docs/api-reference.md)；插件遵循的 Cordis 开发规范见 [`docs/harness-plugin-spec.md`](docs/harness-plugin-spec.md)�?
## 工具清单

注册�?`ctx.tools` 上的 26 �?`harness_*` 工具�?
| 类别 | 工具 |
| --- | --- |
| 状�?| `harness_deploy_status`、`harness_dashboard` |
| 服务�?| `harness_configure_server`、`harness_list_servers`、`harness_remove_server`、`harness_test_connection` |
| 项目 | `harness_save_project`、`harness_list_projects`、`harness_get_project`、`harness_remove_project`、`harness_validate_config` |
| 部署与回�?| `harness_deploy_plan`、`harness_deploy`、`harness_rollback`、`harness_list_releases` |
| 确认 | `harness_confirm_deploy`、`harness_pending_confirmations` |
| 进度与报�?| `harness_deploy_progress`、`harness_deploy_report`、`harness_deploy_permissions`、`harness_deploy_history` |
| 运维 | `harness_service_control`、`harness_read_logs`、`harness_resource_overview`、`harness_batch_operation` |
| 审计 | `harness_audit_log` |

## 部署方式

一个项目可以同时保存本机目录（`localPath`）与远程仓库（`repoUrl`），部署前用 `harness_deploy_plan` 看候选方式：

- `upload`：把本机代码上传到服务器再构建（默认）�?- `git`：在服务器上 `git clone --depth 1` 拉取 `repoUrl`/`branch`/`commit`�?
`harness_deploy` 新增 `mode` 参数（`upload` | `git`）。项目同时具备两种来源又没有�?`mode` 时，部署会拒绝执行并返回可选方式，避免"猜错一次、白跑十分钟"�?
`buildOn` 决定在哪里构建：

- `server`（默认）：上传源码后在服务器上跑 `installCommand` / `buildCommand`�?- `local`：先在本机临时沙箱目录（系统临时目录�?`dsh-deploy-sandbox/<releaseId>`）里跑同样的命令，产物上传服务器，服务端不再安装依赖、不再构建。适合服务器内存紧张、网络不�?npm/PyPI、或本机已有依赖缓存的情况�?
本机沙箱失败会立即中止，不会污染服务器。沙箱默认清理，但如果该次部署被保留（确认时选择"保留沙箱"），下次 `buildOn=local` 部署会复用同一目录，省掉重复的依赖安装�?
## 监控与报�?
- 进度账本：`<dataDir>/progress/<releaseId>.jsonl`，逐步记录 job/step/log/done 事件，`harness_deploy_progress` 读取（可只看某个 release，也可列出最近任务）�?- 部署报告：每次部署结束写一份中�?Markdown（服务器信息、部署路径、`current` 指向、命令、环境变量键与脱敏值、步骤时间线、失败详情），存放在 `<dataDir>/reports/<projectId>/<releaseId>.md`，并默认上传一份到服务�?`<remotePath>/reports/<releaseId>.md`（`reportUpload: false` 可关闭）�?- 权限与系统变更记录：另一份独�?Markdown（`<releaseId>-permissions.md`），写清这次部署到底放开了哪些权限：SSH 接入�?sudo 使用、监听的端口、systemd 单元、文件与目录属主权限、数据库/Redis 授权（含 `SHOW GRANTS` 原文）、装过的系统软件包、生成的脚本、以及可回收项�?- 部署脚本：默认在服务�?`<remotePath>/scripts/` 生成 `start.sh` / `stop.sh` / `restart.sh` / `status.sh`�?755），内容�?`serviceManager` 生成，可直接执行�?- Web 面板：插件启动时�?`127.0.0.1:7317` 起一�?JSON API + 页面（`harness_dashboard` 返回地址），7 个标签页：概览、部署历史、任务进度、部署报告、权限文档、项目、服务器；支�?确认部署完成"与沙箱处置。同�?`client.js` �?DSH Web GUI �?`main` 区域注册"部署"页面，读同一�?API�?

## 典型用法

�?Harness 会话中直接说�?
1. `配置服务�?prod-01�?0.0.0.5 �?22 端口，账�?deploy，密�?...，并测试连接`
2. `保存一个项�?dsh-web：从 GitHub 拉取 deepseek-harness，部署到 /opt/dsh/web，端�?3080，安�?pnpm install，构�?pnpm run build，启�?pnpm dsh web --host 0.0.0.0，健康检�?/`
3. `先校验配置，然后�?plan 看一下部署方式，确认后部�?dsh-web`
4. `部署时在本机打包（buildOn=local），部署完给我报告`
5. 之后可说 `看看部署进度`、`查看 dsh-web 状态和日志`、`重启所有项目`、`回滚到上一个版本`、`打开部署面板`

部署、回滚、停止与批量操作属于高风险动作，会先向用户确认再执行�?
## 数据与安�?
- `store.json` �?`server.password` �?`project.env` 的值均�?`enc:v1:` 密文；主密钥 `.master.key` 权限 0600，位�?`dataDir`�?- `audit.jsonl` 记录时间、操作、目标、结果、耗时与错误，敏感字段自动脱敏�?- 部署使用版本�?release 目录 + `current` 软链；回滚是切回旧软链并重启，速度快且可预测�?- 远程命令统一带超时；检测到调用方中止信号时停止等待�?- 面板与报告从不返回环境变量明文：`/api/state` 只给 `envKeys`，报告里的值经过脱敏�?
## 项目结构

```
dsh-deploy-plugin/
├── cordis.yml                 # 本地开发加载补丁（相对路径�?├── cordis.patch.yml           # bundle 层，按包名引用插�?├── package.json               # engines.dsh、peerDependencies、dsh.bundle、dsh.client
├── client.js                  # DSH Web GUI 页面（懒加载 CJS 工厂，免构建�?├── tsconfig.json / tsconfig.build.json
├── src/                       # TypeScript 源码
�?  ├── index.ts               # 插件入口：name / inject / Config / apply
�?  ├── tools.ts               # 26 个工具的 defineTool 定义
�?  ├── engine.ts              # 部署（upload/git/local 构建）、回滚、运维、批�?�?  ├── local.ts               # 本机打包沙箱（复制、执行、产物上传）
�?  ├── progress.ts            # 进度账本（JSONL�?�?  ├── report.ts              # 部署报告 + 权限记录 + 事实采集（Markdown 渲染与存储）
�?  ├── scripts.ts             # 启动/停止/重启/状态脚本生�?�?  ├── server.ts              # 本地面板 HTTP 服务�?JSON API
�?  ├── store.ts               # 加密存储与审�?�?  ├── ssh.ts                 # ssh2 封装（超�?中止/SFTP/流式日志�?�?  └── crypto.ts / validator.ts / errors.ts / types.ts
├── lib/                       # 编译产物（git 安装必需，随仓库提交�?├── site/                      # 插件市场索引与图�?�?  ├── index.json
�?  └── icons/dsh-deploy-plugin.svg
├── docs/
�?  ├── config-fields.md
�?  ├── api-reference.md
�?  └── harness-plugin-spec.md
├── LICENSE                    # MIT
└── README.md
```

## 验证记录

- 使用 DSH `0.2.2-rc.5` 配套的共享依赖重装后，`npm run typecheck` �?`npm run build` 均通过
- 本地冒烟测试�?126 项全部通过：`node _smoke/smoke.mjs`�?9 项，v1.1.0 基线�? `node _smoke/smoke2.mjs`�?7 项，v1.2.3 新增），覆盖加密落盘、进度账本折叠、报告与权限文档渲染/脱敏/存储、事实采集解析、脚本生成、确认流转（含沙箱保�?清除）、面�?10 个路由与 404�?6 个工具的注册与调�?- 26 个工具在真实 `defineTool` 下注册成功，`projectToolSchema` 输出 schema 合法
- 配置类工具调用、加密往返、无明文泄漏验证通过
- 部署流水线模拟：成功路径 10 步全绿；构建失败时自动回滚并恢复上一版本
- 市场索引通过官方校验器验证，raw URL 可访�?- 经实际安装测试：`v1.0.0` 标签对应的版本可�?DSH 上正常安�?
## 已知限制

- 仅支�?SSH 密码认证，不支持私钥或跳板机�?- `sudo -n` 需要目标机预先配置免密 sudo�?- `upload` 模式排除 `.git`、`node_modules`、`dist` 等目录，不做差量同步�?- 本机沙箱用的是本机同样的 `installCommand` / `buildCommand`，因此宿主机需要装好对应的包管理器；沙箱不会自动安�?Node/Python 运行时�?- DSH 预览版迭代快，升�?Harness 后请重新运行 `npm run typecheck` 确认 API 兼容�?
## 维护者更新流�?
本仓库已是可分发 bundle：`package.json` 声明 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`engines.dsh` 覆盖 rc.5 �?alpha 两条版本线，dsh 共享包放�?`peerDependencies`。修改源码后必须重新编译并提�?`lib/`，否�?git 安装运行的仍是旧代码�?
```sh
npm install
npm run build
git add -A && git commit -m "update plugin" && git push
```

发版时还需递增 `package.json` �?`version`，更�?`site/index.json` �?`version`、`publishTimestamp`（Unix 秒）�?`source.commit`（指向包含该版本代码的提交），并重新用官方校验器验证索引�?
## 许可�?
[MIT](LICENSE) © 2026 lgk2019
