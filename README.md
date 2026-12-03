# dsh-deploy-plugin（DeepSeek Harness 版）

一个面向 **DeepSeek Harness** 的插件：在 Harness 会话里配置目标服务器，然后用自然语言完成多项目的一键部署、回滚和日常运维。

> 这是 Cordis/TypeScript 插件，运行在 DeepSeek Harness 进程内；与 WorkBuddy 的同名 MCP 插件是两套独立实现，互不影响。

## 功能

- 服务器配置与连接测试（SSH 账号密码、Node/Git 运行时、磁盘）
- 多项目配置；代码来源支持 Git 克隆/拉取与本地目录 SFTP 上传
- 一键部署：预检 → 拉取代码 → 安装依赖 → 构建 → 切换 `current` 软链 → 启动 → 健康检查 → 清理旧版本；失败自动回滚
- 运维：启动/停止/重启/状态、日志、资源概览、批量操作
- 安全：密码与环境变量 aes-256-gcm 加密落盘、输出脱敏、危险命令拦截、审计日志、超时与中止信号

## 环境要求

- DeepSeek Harness `>=0.2.2-rc.5 <0.3.0`（同时兼容 `0.2.2-rc.5` 与 `0.2.3-alpha.x` 系列；v1.0.1 起已对齐 rc.5 依赖：cordis `~4.1.0`、dsh-tools `0.2.2-rc.5`）
- Node.js `^22.19.0` 或 `>=24`
- 本机 `npm install`（首次）与目标服务器开启 SSH 密码登录

## 安装与加载

### 方式 A：从 GitHub 安装（推荐）

仓库已包含编译产物 `lib/`，git 安装**无需构建授权**：

```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin
```

或锁定提交，避免后续推送改变实际运行内容：

```sh
dsh plugin --profile <name> add github:lgk2019/dsh-deploy-plugin#<commit-sha>
```

用 `dsh --profile <name> --dump-config` 确认出现 `# == dsh-deploy-plugin` 层，随后启动 Harness。

也可通过插件市场索引安装：在 Harness 插件页打开**实验性插件 → 自定义插件索引**，进入**发现** → **添加索引源**，填入：

```
https://raw.githubusercontent.com/lgk2019/dsh-deploy-plugin/main/site/index.json
```

找到 **Harness Deploy Kit** 后确认安装（索引里的版本已锁定到具体 commit）。

### 方式 B：本地源码 / `--patch` 加载（开发调试）

1. 安装依赖：

   ```sh
   cd dsh-deploy-plugin
   npm install
   ```

2. `cordis.yml` 已使用**相对路径**，无需按机器修改：

   ```yaml
   - insert:
       - id: dsh-deploy-plugin
         name: './src/index.ts'          # 相对 cordis.yml 所在目录解析
         config:
           dataDir: '~/.dsh-deploy-plugin'  # ~ 展开为 HOME / USERPROFILE
           sshTimeout: 15
           maxParallel: 4
   ```

3. 从已构建好的 Harness 源码仓库启动，并挂载该补丁：

   ```sh
   pnpm dsh web --patch ./path/to/dsh-deploy-plugin/cordis.yml
   ```

   打开 `http://127.0.0.1:3080`，在会话里说“列出部署工具”即可验证。

> 插件 `insert` 中的 `./` 相对路径由 Harness 相对补丁文件解析并转为 file URL（官方测试已覆盖）；`--patch` 参数本身是相对当前工作目录的普通文件路径。若把插件移动到别处，无需改 `cordis.yml`。

### 发布与更新（维护者）

本仓库已是可分发 bundle：`package.json` 声明 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`engines.dsh` 为 `>=0.2.2-rc.5 <0.3.0 || >=0.2.3-alpha.3 <0.3.0`（覆盖 rc.5 与 alpha 两条版本线），dsh 共享包放在 `peerDependencies`，编译产物 `lib/` 随仓库提交（git 安装不跑 build）。

更新源码后需重新编译并提交产物：

```sh
npm install
npm run build      # 重新生成 lib/
git add -A && git commit -m "update plugin" && git push
```

市场索引：`site/index.json` 已用官方 `@deepseek-ai/dsh-plugin-market-index` 校验器验证通过，版本 `source` 指向 GitHub 提交（40 位 SHA）。每次发版更新 `version`、`publishTimestamp`（Unix 秒）与 `commit`，再把 `site/` 放到静态主机（GitHub Pages / 对象存储），`icons/` 与 `index.json` 保持同级。

## 配置字段

`dataDir`：加密配置库与审计日志目录，默认 `~/.dsh-deploy-plugin`。
`sshTimeout`：SSH 连接超时秒数（1–300），默认 15。
`maxParallel`：批量操作并发上限（1–10），默认 4。

服务器与项目字段见 [`docs/config-fields.md`](docs/config-fields.md)；工具参数与返回结构见 [`docs/api-reference.md`](docs/api-reference.md)；这套插件所遵循的 Cordis 开发规范见 [`docs/harness-plugin-spec.md`](docs/harness-plugin-spec.md)。

## 典型用法

在 Harness 会话中直接说：

1. `配置服务器 prod-01：10.0.0.5 的 22 端口，账号 deploy，密码 ...，并测试连接`
2. `保存一个项目 dsh-web：从 GitHub 拉取 deepseek-harness，部署到 /opt/dsh/web，端口 3080，安装 pnpm install，构建 pnpm run build，启动 pnpm dsh web --host 0.0.0.0，健康检查 /`
3. `先校验配置，然后一键部署 dsh-web`
4. 之后可说 `查看 dsh-web 状态和日志`、`重启所有项目`、`回滚到上一个版本`

部署、回滚、停止、批量操作属于高风险动作，插件会先向用户确认再执行。

## 数据与安全

- `store.json` 中 `server.password` 与 `project.env` 的值均为 `enc:v1:` 密文；主密钥 `.master.key` 权限 0600，位于 `dataDir`。
- `audit.jsonl` 记录时间、操作、目标、结果、耗时与错误，敏感字段自动脱敏。
- 部署使用版本化 release 目录 + `current` 软链，回滚是切回旧软链并重启，速度快且可预测。
- 远程命令统一带超时；检测到调用方中止信号时停止等待。

## 项目结构

```
dsh-deploy-plugin/
├── cordis.yml                 # 本地加载补丁
├── package.json / tsconfig.json
├── src/
│   ├── index.ts               # 插件入口：Config / inject / apply
│   ├── tools.ts               # 18 个工具的 defineTool 定义
│   ├── engine.ts              # 部署、回滚、运维、批量
│   ├── store.ts               # 加密存储与审计
│   ├── ssh.ts                 # ssh2 封装（超时/中止/SFTP）
│   ├── crypto.ts / validator.ts / errors.ts / types.ts
├── cordis.patch.yml          # bundle 层，按包名引用插件
├── lib/                      # 编译产物（npm pack 只包含这里）
├── site/                     # 插件市场索引与图标
│   ├── index.json
│   └── icons/dsh-deploy-plugin.svg
└── docs/
    ├── config-fields.md
    ├── api-reference.md
    └── harness-plugin-spec.md   # Cordis 插件开发规范
```

## 验证记录

- `npx tsc --noEmit` 通过
- Node 22 原生类型剥离语法检查通过（9 个源文件）
- 18 个工具注册与配置类调用冒烟测试通过
- 加密落盘验证：store.json 中无明文密码/环境变量，加解密往返一致
- 部署流水线模拟：成功路径 10 步全绿；构建失败时自动回滚并恢复上一版本

## 已知限制

- 仅支持 SSH 密码认证，不支持私钥或跳板机。
- `sudo -n` 需要目标机预先配置免密 sudo。
- `upload` 模式排除 `.git`、`node_modules`、`dist` 等目录，不做差量同步。
- 本插件针对上述 alpha 依赖版本；Harness 预览版升级可能带来破坏性变更，升级后请重新运行类型检查。
