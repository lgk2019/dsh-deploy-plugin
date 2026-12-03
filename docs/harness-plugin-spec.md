# DeepSeek Harness 插件开发规范（Cordis）

本文整理一套可复用的 **DeepSeek Harness 插件规范**：插件是什么、如何声明、如何注册工具、如何接受配置、如何被本地加载，以及错误与安全的约定。内容来自 Harness 官方仓库文档与已发布包的 `.d.ts`，并以本插件 `dsh-deploy-plugin` 作为参考实现。

> 适用版本：Harness `>=0.2.2-rc.5 <0.3.0` 与 `0.2.3-alpha.x` 两条版本线均验证通过。依赖需与目标版本对齐：
> - rc.5 线：Cordis `~4.1.0`、schemastery `~3.19.0`、dsh-tools/dsh-error `0.2.2-rc.5`
> - alpha 线：Cordis `~4.2.0-alpha.2`、schemastery `~3.20.0-alpha.2`、dsh-tools/dsh-error `0.2.3-alpha.3`
>
> 两条线的 `defineTool`、`HarnessError`、`ctx.tools.register` API 契约一致，源码无需分支；只需让 `engines.dsh` 覆盖目标范围（`>=0.2.2-rc.5 <0.3.0 || >=0.2.3-alpha.3 <0.3.0`），并重跑 `tsc --noEmit` 与加载验证。预览版迭代快，升级后务必重新验证。

---

## 1. 插件是什么

Harness 的插件就是**一个导出 `apply` 的模块**。框架加载时调用 `apply(ctx)`，插件通过上下文 `ctx` 注册能力（工具、服务、事件、定时器）。`ctx` 上注册的一切在卸载时自动清理，无需手写 `removeListener` / `clearInterval`；需要手动释放的资源用 `ctx.effect()` 返回清理函数。

三种等价形态：

```ts
// 函数式（推荐）
import type { Context } from '@deepseek-ai/cordis'
export const name = 'my-plugin'
export const inject = ['tools']
export function apply(ctx: Context) { /* ... */ }

// 对象式
export default {
  name: 'my-plugin',
  inject: ['tools'],
  apply(ctx: Context) { /* ... */ },
}

// 类式（需要向其他插件提供服务时）
import { Service, type Context } from '@deepseek-ai/cordis'
export default class MyService extends Service {
  static inject = ['tools']
  constructor(ctx: Context) { super(ctx, 'myService') }
}
```

## 2. 项目结构与包清单

```
my-plugin/
├── package.json          # type: module；main/types 指向 src/index.ts
├── tsconfig.json         # NodeNext + ESM；允许 .ts 扩展名导入
├── cordis.yml            # 本地加载补丁（见第 6 节）
└── src/
    ├── index.ts          # 入口：name / inject / Config / apply
    ├── tools.ts          # defineTool 工具定义与注册
    ├── engine.ts         # 业务逻辑
    └── ...               # 存储、加密、校验、错误等
```

`package.json` 要点：

```json
{
  "name": "my-plugin",
  "type": "module",
  "main": "src/index.ts",
  "types": "src/index.ts",
  "engines": { "node": ">=22.19.0", "dsh": ">=0.2.2-rc.5 <0.3.0 || >=0.2.3-alpha.3 <0.3.0" },
  "peerDependencies": {
    "@deepseek-ai/cordis": ">=4.1.0 <5.0.0",
    "@deepseek-ai/dsh-tools": ">=0.2.2-rc.5 <0.3.0",
    "@deepseek-ai/schemastery": ">=3.19.0 <4.0.0",
    "@deepseek-ai/dsh-error": ">=0.2.2-rc.5 <0.3.0"
  },
}
```

**依赖版本必须与 Harness 运行时对齐**：alpha 版的 dsh-tools 要求较新的 Cordis，用 `latest` 会产生 peer 冲突。Node 要求 `^22.19.0` 或 `>=24`。

## 3. 入口契约

- `name`：插件唯一标识，与补丁 `insert.id` 对应。
- `inject`：依赖的服务名数组（如 `['tools']`）；框架确保依赖就绪后才执行 `apply`，因此 `ctx.tools` 可直接使用。
- `Config`：Schemastery schema，声明用户可配置项及默认值。
- `apply(ctx, config)`：注册逻辑入口，返回 `void` 或 `Promise<void>`。

参考实现（`src/index.ts`）：

```ts
export const name = 'dsh-deploy-plugin'
export const inject = ['tools']

export interface Config extends PluginConfig {}

export const Config = Schema.object({
  dataDir: Schema.string().default('~/.dsh-deploy-plugin'),
  sshTimeout: Schema.number().min(1).max(300).default(15),
  maxParallel: Schema.number().min(1).max(10).default(4),
})

export async function apply(ctx: Context, config: Config): Promise<void> {
  // 展开 ~、初始化存储、注册工具 … ……
}
```

## 4. 工具注册规范

工具通过 `ctx.tools.register(defineTool(...))` 注册（来自 `@deepseek-ai/dsh-tools`）。定义包含四部分：

| 字段 | 含义 |
|---|---|
| `name` | 工具名，建议带命名空间前缀（本插件用 `harness_`），避免与内置工具冲突 |
| `description` | 给模型看的用途说明，写清前置条件与副作用 |
| `parameters` | JSON Schema 风格 DSL：`type` / `description` / `required` / `default` / `enum`，对象用 `properties` + `additionalProperties`，数组用 `items` |
| `output` | `{ schema, render }`：`schema` 描述返回结构，`render` 把结果转成给模型看的文本块 |
| `execute(args, exec)` | 异步执行；`exec.signal` 是调用方中止信号，长操作必须遵守；返回 `{ ok, data, error }` |

参考实现（`src/tools.ts`）：

```ts
import { defineTool } from '@deepseek-ai/dsh-tools'

const OUTPUT = {
  type: 'object' as const,
  additionalProperties: false as const,
  properties: {
    ok: { type: 'boolean' as const, required: true as const },
    data: { type: 'string' as const, required: true as const },
    error: { type: 'string' as const },
  },
}

function makeTool(name, description, parameters, run) {
  return defineTool({
    name,
    description,
    parameters,
    output: {
      schema: OUTPUT,
      render: (_args, value) => [{ type: 'text' as const, text: value.data }],
    },
    async execute(args, exec) {
      const data = await run(args, exec.signal)
      return { ok: true, data: JSON.stringify(redact(data), null, 2), error: '' }
    },
  })
}
```

约定：

- 返回结构统一为 `{ ok, data, error }`，`data` 用 JSON 字符串，便于模型阅读和程序解析。
- 高风险动作（部署、回滚、停止、批量操作）在工具描述中写明需要用户确认。
- 敏感字段在序列化前统一脱敏；不要把密钥、Token 放进 `description` 或返回值。

## 5. 错误规范

用 `@deepseek-ai/dsh-error` 的 `HarnessError` 派生领域错误，携带**稳定 code**，便于模型/上层机械路由：

```ts
import { HarnessError } from '@deepseek-ai/dsh-error'

export const Codes = {
  CONFIG: 'DSH_DEPLOY_CONFIG',
  NOT_FOUND: 'DSH_DEPLOY_NOT_FOUND',
  VALIDATION: 'DSH_DEPLOY_VALIDATION',
  // ...
} as const

export class DeployError extends HarnessError {
  readonly details: Record<string, unknown>
  constructor(message: string, code: string, details = {}, options?: ErrorOptions) {
    super(message, code, options)
    this.details = details
  }
}
```

工具内部预期失败抛 `DeployError`；参数校验失败用专门的 `invalidArgs()` 工厂。不要在错误信息里回显密码或完整命令。

## 6. 本地加载与 `cordis.yml` 补丁规范

本地插件通过 `cordis.yml`（Web 覆盖层）插入。**关键路径规则**（官方 `loadOptionalPatches` 测试已确认）：

- `insert` 条目的 `name`：
  - `./xxx` / `../xxx` 相对路径 → **相对补丁文件所在目录**解析，并转成 `file://` URL；
  - 本机绝对路径 → 转成 `file://` URL（解决 Windows 盘符被当作 URL scheme、文件名含 `#`/`%` 的问题）；
  - 已是 `file://` URL → 原样保留；裸包名 / `cordis:group` → 原样保留。
- **顶层覆盖项**（非 `insert`）的 `name` 保持字面量，不做转换。
- 补丁只贡献配置，不改变 loader 解析模块路径时使用的 profile 目录。
- 因此推荐写相对路径，目录搬家无需改文件；不要写死机器绝对路径。

本插件的 `cordis.yml`：

```yaml
- insert:
    - id: dsh-deploy-plugin
      name: './src/index.ts'          # 相对本文件解析
      config:
        dataDir: '~/.dsh-deploy-plugin'  # ~ 在插件入口展开为 HOME / USERPROFILE
        sshTimeout: 15
        maxParallel: 4
```

启动方式（在 Harness 源码仓库执行）：

```sh
pnpm dsh web --patch ./path/to/dsh-deploy-plugin/cordis.yml
```

`--patch` 指向补丁文件本身，可用相对路径（相对当前工作目录）。打开 `http://127.0.0.1:3080`，在会话里说“列出部署工具”即可验证加载成功。

## 7. 安全与可靠性约定

- **密钥落盘**：密码 / env 值用 `aes-256-gcm` 加密，密钥文件 `.master.key` 权限 0600，放在插件数据目录；配置项用 `~` 前缀避免写死用户目录。
- **输出脱敏**：所有工具返回值与审计记录经 `redact()` 递归处理，敏感键（password / secret / token / api_key 等）只显示掩码或 `<encrypted>`。
- **审计**：时间、操作、目标、结果、耗时、错误写入 `audit.jsonl`。
- **校验**：危险命令黑名单 + 字段校验（路径必须绝对、端口范围、枚举值），配置错误在部署前拦截。
- **超时与中止**：远程命令统一带超时；遵守 `exec.signal`，调用方中止时停止等待。
- **可回滚**：版本化 release 目录 + `current` 软链；失败切回旧版本并重启，状态可预测。

## 8. 验证清单

一个插件交付前应通过：

1. `npx tsc --noEmit` 类型检查通过；Node 原生类型剥离（`--experimental-strip-types --check`）通过——注意避免使用 constructor parameter properties 等需要编译的语法。
2. 用最小 `ctx` 模拟注册工具，确认工具数量与名称、参数 schema 合法、配置类调用返回符合预期。
3. 加密往返验证：配置文件中无明文密钥，解密结果与输入一致。
4. 部署/失败回滚流水线模拟（mock SSH）：成功路径全绿，失败时触发回滚并恢复上一版本。
5. 实际加载验证：`pnpm dsh web --patch ...` 后工具出现在会话中。

## 9. 打包、分发与插件市场

本地 `--patch` 只适合开发。对外分发要把插件做成 **bundle**：

```json
// package.json
{
  "main": "lib/index.js",
  "files": ["lib", "cordis.patch.yml", "README.md"],
  "engines": { "node": ">=22.19.0", "dsh": ">=0.2.2-rc.5 <0.3.0 || >=0.2.3-alpha.3 <0.3.0" },
  "scripts": { "build": "tsc -p tsconfig.build.json", "prepack": "npm run build" },
  "dependencies": { "ssh2": "^1.17.0" },
  "peerDependencies": { "@deepseek-ai/cordis": "...", "@deepseek-ai/dsh-tools": "..." },
  "dsh": { "bundle": { "patch": "./cordis.patch.yml" } }
}
```

关键规则：

- **两种 manifest**：bundle 的 `dsh.bundle` 回答「贡献什么 patch」；profile 的 `dsh.profile.bundles` 回答「按什么顺序组合」。两者互斥。
- **patch 按包名引用**：bundle 的 `cordis.patch.yml` 用 `name: <包名>` 而非相对源码路径，让 Node 从已安装包解析。
- **共享实例放 peer**：需要与宿主共享实例的 `@deepseek-ai/dsh*` 包同时声明在 `peerDependencies` 与 `devDependencies`；第三方库（如 `ssh2`）放 `dependencies`。
- **TS 必须预编译**：git 安装拉源码不会跑 `build`，要么提供自包含的 `prepare` 脚本并要求用户授权构建，要么发布预构建产物（npm / tarball）。本地开发用 `cordis.yml` + `.ts`，分发用 `lib/*.js` + `cordis.patch.yml`。
- **安装**：`dsh plugin --profile <name> add <包名>`；用 `dsh --profile <name> --dump-config` 确认层已激活。

**插件市场**没有官方中央提交入口，而是第三方索引：

- 索引是 UTF-8 JSON（`format: 1`），列出插件名、展示元数据与版本；版本 `source` 仅支持 `{ type: npm }` 或 `{ type: git, url, commit, path? }`。
- 把 `index.json` 和 `icons/` 放到任意静态主机（GitHub Pages / 对象存储 / 对象存储的 https URL），用户开启「自定义插件索引」并粘贴 URL 即可浏览安装。
- 本仓库的 `site/` 即索引站点样例，已用官方 `@deepseek-ai/dsh-plugin-market-index` 的 `parseMarketIndex` 校验通过。
- 索引是第三方内容，DSH 只校验格式不验证声明；只添加可信索引源。

## 10. 参考与出处

- 官方教程：`docs/user/develop/basic/index.zh.md`（第一个插件）、`tool.zh.md`（工具 DSL）、`config.zh.md`（配置）
- 路径解析：`packages/boot/app-boot/tests/user-patches.spec.ts`（相对/`file://` 转换测试）
- 类型契约：`@deepseek-ai/dsh-tools` 的 `lib/types/schema.d.ts`、`@deepseek-ai/dsh-error` 的 `index.d.ts`
- 本插件实现：`src/index.ts`（入口）、`src/tools.ts`（工具）、`src/crypto.ts`（加密）、`src/engine.ts`（引擎）
