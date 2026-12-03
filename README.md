# dsh-deploy-plugin

一个面向 **DeepSeek Harness** 的插件：在 Harness 会话里配置目标服务器，然后用自然语言完成多项目的一键部署、失败回滚和日常运维。

> 这是运行在 Harness 进程内的 Cordis / TypeScript 插件。它与 WorkBuddy 的同名 MCP 插件是两套独立实现，互不依赖、互不影响。

## 版本状态

| 项目 | 值 |
| --- | --- |
| Git 版本标签 | **`v1.0.0`**（第一个经实测可安装、可运行的版本） |
| 包版本（`package.json` / 市场索引） | `1.0.1` |
| 适用 DSH | `0.2.2-rc.5` 与 `0.2.3-alpha.x` 系列（`>=0.2.2-rc.5 <0.3.0 \|\| >=0.2.3-alpha.3 <0.3.0`） |
| 许可证 | MIT |

早期的 `1.0.0` 因 `engines.dsh` 门槛设置过高（`>=0.2.3-alpha.3`），在 DSH `0.2.2-rc.5` 上会被拒绝安装。`1.0.1` 放开了兼容区间并对齐 rc.5 的共享依赖版本，经实测可正常安装使用；`v1.0.0` 标签即标记这一第一个可用版本，便于锁定安装。

## 功能

- **服务器管理**：配置 SSH 目标机，测试连接、主机指纹、Node / Git 运行时与磁盘空间
- **多项目管理**：代码来源支持 Git 克隆/拉取与本地目录 SFTP 上传；可配置运行目录、安装/构建/启停命令、服务端口、环境变量、健康检查
- **一键部署**：预检 → 拉取代码 → 安装依赖 → 构建 → 切换 `current` 软链 → 启动 → 健康检查 → 清理旧版本；任何一步失败自动回滚到上一版本
- **日常运维**：启动/停止/重启、状态、日志、健康检查、资源概览、批量操作
- **安全**：密码与环境变量 AES-256-GCM 加密落盘、输出脱敏、危险命令拦截、审计日志、超时与调用方中止信号

## 环境要求

- DeepSeek Harness `0.2.2-rc.5` 或 `0.2.3-alpha.x`（0.3.0 及以上不在支持范围）
- Node.js `^22.19.0` 或 `>=24`
- 目标服务器开启 SSH 密码登录；systemd / pm2 模式还需相应权限

## 安装

### 方式 A：从 GitHub 安装（推荐）

仓库包含编译产物 `lib/`，git 安装**无需构建授权**：

```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin
```

如需锁定到第一个可用版本标签，避免后续推送改变运行内容：

```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin#v1.0.0
```

也可锁定到市场索引里固定的具体提交，提交 SHA 见 [`site/index.json`](site/index.json) 的 `plugins[0].versions[0].source.commit`：

```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin#<commit-sha>
```

安装后用 `dsh --profile <name> --dump-config` 确认出现 `# == dsh-deploy-plugin` 层，再启动 Harness。

### 方式 B：从插件市场发现页安装

在 Harness 插件页打开**实验性插件 → 自定义插件索引**，进入**发现** → **添加索引源**，填入：

```
https://raw.githubusercontent.com/lgk2019/dsh-deploy-plugin/main/site/index.json
```

找到 **Harness Deploy Kit** 后确认安装。索引里的版本来源已锁定到具体 commit，并用官方 `@deepseek-ai/dsh-plugin-market-index` 校验器验证通过。

### 方式 C：本地源码 / `--patch` 加载（开发调试）

1. 安装依赖：

   ```sh
   cd dsh-deploy-plugin
   npm install
   ```

2. `cordis.yml` 已使用相对路径，无需按机器修改：

   ```yaml
   - insert:
       - id: dsh-deploy-plugin
         name: './src/index.ts'            # 相对 cordis.yml 所在目录解析
         config:
           dataDir: '~/.dsh-deploy-plugin' # ~ 展开为 HOME / USERPROFILE
           sshTimeout: 15
           maxParallel: 4
   ```

3. 从已构建好的 Harness 源码仓库启动，并挂载该补丁：

   ```sh
   pnpm dsh web --patch ./path/to/dsh-deploy-plugin/cordis.yml
   ```

   打开 `http://127.0.0.1:3080`，在会话里说“列出部署工具”即可验证。

> `insert` 中的 `./` 相对路径由 Harness 相对补丁文件解析并转为 file URL；`--patch` 参数本身是相对当前工作目录的普通文件路径。插件目录搬家后无需改 `cordis.yml`。

## 配置

插件级配置：

| 字段 | 说明 | 默认值 |
| --- | --- | --- |
| `dataDir` | 加密配置库、进度账本、部署报告与审计日志目录 | `~/.dsh-deploy-plugin` |
| `sshTimeout` | SSH 连接超时秒数（1–300） | `15` |
| `maxParallel` | 批量操作并发上限（1–10） | `4` |
| `dashboardEnabled` | 是否启动本地面板 HTTP 服务 | `true` |
| `dashboardPort` | 面板起始端口（1024–65535，被占用时向后顺延） | `7317` |
| `dashboardBind` | 面板监听地址 | `127.0.0.1` |

服务器与项目字段见 [`docs/config-fields.md`](docs/config-fields.md)；工具参数与返回结构见 [`docs/api-reference.md`](docs/api-reference.md)；插件遵循的 Cordis 开发规范见 [`docs/harness-plugin-spec.md`](docs/harness-plugin-spec.md)。

## 工具清单

注册在 `ctx.tools` 上的 22 个 `harness_*` 工具：

| 类别 | 工具 |
| --- | --- |
| 状态 | `harness_deploy_status`、`harness_dashboard` |
| 服务器 | `harness_configure_server`、`harness_list_servers`、`harness_remove_server`、`harness_test_connection` |
| 项目 | `harness_save_project`、`harness_list_projects`、`harness_get_project`、`harness_remove_project`、`harness_validate_config` |
| 部署与回滚 | `harness_deploy_plan`、`harness_deploy`、`harness_rollback`、`harness_list_releases` |
| 进度与报告 | `harness_deploy_progress`、`harness_deploy_report` |
| 运维 | `harness_service_control`、`harness_read_logs`、`harness_resource_overview`、`harness_batch_operation` |
| 审计 | `harness_audit_log` |

## 部署方式

一个项目可以同时保存本机目录（`localPath`）与远程仓库（`repoUrl`），部署前用 `harness_deploy_plan` 看候选方式：

- `upload`：把本机代码上传到服务器再构建（默认）。
- `git`：在服务器上 `git clone --depth 1` 拉取 `repoUrl`/`branch`/`commit`。

`harness_deploy` 新增 `mode` 参数（`upload` | `git`）。项目同时具备两种来源又没有传 `mode` 时，部署会拒绝执行并返回可选方式，避免"猜错一次、白跑十分钟"。

`buildOn` 决定在哪里构建：

- `server`（默认）：上传源码后在服务器上跑 `installCommand` / `buildCommand`。
- `local`：先在本机临时沙箱目录（系统临时目录下 `dsh-deploy-sandbox/<releaseId>`）里跑同样的命令，产物上传服务器，服务端不再安装依赖、不再构建。适合服务器内存紧张、网络不通 npm/PyPI、或本机已有依赖缓存的情况。

本机沙箱失败会立即中止，不会污染服务器；结束时无论成败都会清理沙箱目录。

## 监控与报告

- 进度账本：`<dataDir>/progress/<releaseId>.jsonl`，逐步记录 job/step/log/done 事件，`harness_deploy_progress` 读取（可只看某个 release，也可列出最近任务）。
- 部署报告：每次部署结束写一份中文 Markdown（服务器信息、部署路径、`current` 指向、命令、环境变量键与脱敏值、步骤时间线、失败详情），存放在 `<dataDir>/reports/<projectId>/<releaseId>.md`，并默认上传一份到服务器 `<remotePath>/reports/<releaseId>.md`（`reportUpload: false` 可关闭）。
- Web 面板：插件启动时在 `127.0.0.1:7317` 起一个只读 JSON API + 页面（`harness_dashboard` 返回地址）。同时 `client.js` 在 DSH Web GUI 的 `main` 区域注册"部署"页面，读同一套 API，可看任务、项目、报告三栏。


## 典型用法

在 Harness 会话中直接说：

1. `配置服务器 prod-01：10.0.0.5 的 22 端口，账号 deploy，密码 ...，并测试连接`
2. `保存一个项目 dsh-web：从 GitHub 拉取 deepseek-harness，部署到 /opt/dsh/web，端口 3080，安装 pnpm install，构建 pnpm run build，启动 pnpm dsh web --host 0.0.0.0，健康检查 /`
3. `先校验配置，然后用 plan 看一下部署方式，确认后部署 dsh-web`
4. `部署时在本机打包（buildOn=local），部署完给我报告`
5. 之后可说 `看看部署进度`、`查看 dsh-web 状态和日志`、`重启所有项目`、`回滚到上一个版本`、`打开部署面板`

部署、回滚、停止与批量操作属于高风险动作，会先向用户确认再执行。

## 数据与安全

- `store.json` 中 `server.password` 与 `project.env` 的值均为 `enc:v1:` 密文；主密钥 `.master.key` 权限 0600，位于 `dataDir`。
- `audit.jsonl` 记录时间、操作、目标、结果、耗时与错误，敏感字段自动脱敏。
- 部署使用版本化 release 目录 + `current` 软链；回滚是切回旧软链并重启，速度快且可预测。
- 远程命令统一带超时；检测到调用方中止信号时停止等待。
- 面板与报告从不返回环境变量明文：`/api/state` 只给 `envKeys`，报告里的值经过脱敏。

## 项目结构

```
dsh-deploy-plugin/
├── cordis.yml                 # 本地开发加载补丁（相对路径）
├── cordis.patch.yml           # bundle 层，按包名引用插件
├── package.json               # engines.dsh、peerDependencies、dsh.bundle、dsh.client
├── client.js                  # DSH Web GUI 页面（懒加载 CJS 工厂，免构建）
├── tsconfig.json / tsconfig.build.json
├── src/                       # TypeScript 源码
│   ├── index.ts               # 插件入口：name / inject / Config / apply
│   ├── tools.ts               # 22 个工具的 defineTool 定义
│   ├── engine.ts              # 部署（upload/git/local 构建）、回滚、运维、批量
│   ├── local.ts               # 本机打包沙箱（复制、执行、产物上传）
│   ├── progress.ts            # 进度账本（JSONL）
│   ├── report.ts              # 部署报告（Markdown 渲染与存储）
│   ├── server.ts              # 本地面板 HTTP 服务与 JSON API
│   ├── store.ts               # 加密存储与审计
│   ├── ssh.ts                 # ssh2 封装（超时/中止/SFTP/流式日志）
│   └── crypto.ts / validator.ts / errors.ts / types.ts
├── lib/                       # 编译产物（git 安装必需，随仓库提交）
├── site/                      # 插件市场索引与图标
│   ├── index.json
│   └── icons/dsh-deploy-plugin.svg
├── docs/
│   ├── config-fields.md
│   ├── api-reference.md
│   └── harness-plugin-spec.md
├── LICENSE                    # MIT
└── README.md
```

## 验证记录

- 使用 DSH `0.2.2-rc.5` 配套的共享依赖重装后，`npm run typecheck` 与 `npm run build` 均通过
- v1.1.0 新增能力的本地冒烟测试 49/49 通过（`node _smoke/smoke.mjs`）：加密落盘与解密往返、进度账本折叠、报告生成与脱敏、本机沙箱复制/执行/超时/失败退出码、`deployPlan` 与缺少 `mode` 时的拒绝、面板 6 个路由与 404、`apply()` 注册 22 个工具且无重名
- 22 个工具在真实 `defineTool` 下注册成功，`projectToolSchema` 输出 schema 合法
- 配置类工具调用、加密往返、无明文泄漏验证通过
- 部署流水线模拟：成功路径 10 步全绿；构建失败时自动回滚并恢复上一版本
- 市场索引通过官方校验器验证，raw URL 可访问
- 经实际安装测试：`v1.0.0` 标签对应的版本可在 DSH 上正常安装

## 已知限制

- 仅支持 SSH 密码认证，不支持私钥或跳板机。
- `sudo -n` 需要目标机预先配置免密 sudo。
- `upload` 模式排除 `.git`、`node_modules`、`dist` 等目录，不做差量同步。
- 本机沙箱用的是本机同样的 `installCommand` / `buildCommand`，因此宿主机需要装好对应的包管理器；沙箱不会自动安装 Node/Python 运行时。
- DSH 预览版迭代快，升级 Harness 后请重新运行 `npm run typecheck` 确认 API 兼容。

## 维护者更新流程

本仓库已是可分发 bundle：`package.json` 声明 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`engines.dsh` 覆盖 rc.5 与 alpha 两条版本线，dsh 共享包放在 `peerDependencies`。修改源码后必须重新编译并提交 `lib/`，否则 git 安装运行的仍是旧代码：

```sh
npm install
npm run build
git add -A && git commit -m "update plugin" && git push
```

发版时还需递增 `package.json` 的 `version`，更新 `site/index.json` 的 `version`、`publishTimestamp`（Unix 秒）与 `source.commit`（指向包含该版本代码的提交），并重新用官方校验器验证索引。

## 许可证

[MIT](LICENSE) © 2026 lgk2019
