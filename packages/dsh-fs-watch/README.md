# dsh-fs-watch

一个 DeepSeek Harness 宿主插件：让 ai 知道自己负责的工作区「上次看见的样子」和「此刻实际的样子」差了什么，并在它准备拿旧内容覆盖新内容时拦一下。

用户向的完整说明（功能、九项配置、限制）见 [docs/DETAIL.md](docs/DETAIL.md)。

## 这个包是什么

- 类型：Host 插件（bundle），包名 `dsh-fs-watch`，`dsh.bundle.patch` 指向 `./cordis.patch.yml`。
- 行 id：`fs-watch`（宿主）。
- 构建：`tsdown` → `lib/index.mjs`；类型检查 `tsc`；测试 `vitest`。

## 装了什么

`cordis.patch.yml` **只插入宿主行**：

```yaml
- insert:
    - id: fs-watch
      name: dsh-fs-watch
      config: {}
```

存储后端与路由**不随包安装**。原因：`dsh-storage-domain` 的 `config` 是整份替换，覆盖它会连带改变别的域的落盘位置——这件事属于部署方，不属于插件。

## 九项配置

九项全部是插件 Config 的 volatile 字段，改完不需要重载插件。

| 键 | 类型 | 出厂 | 管什么 |
|---|---|---|---|
| `autoTrackWrite` | boolean | `true` | 写工具被调用时，目标文件是否自动进追踪 |
| `autoTrackRead` | boolean | `false` | 读工具被调用时，目标文件是否自动进追踪 |
| `ruleMode` | `'scan' \| 'filter'` | `'scan'` | 扫盘：按规则扫工作区；筛选：规则只过滤被自动追踪过的路径 |
| `initialRule` | string | 四行，见下 | 新建会话时复制给它的规则；不影响已有会话 |
| `userRulePanel` | boolean | `true` | 是否提供规则编辑面板 |
| `notifyChanges` | boolean | `true` | 有变动时是否把清单注入上下文 |
| `writeLock` | boolean | `true` | 变动过的文件是否拒绝写入 |
| `trackLimit` | number | `1024` | 本会话最多追踪多少个文件（代码内夹在 16–4096，越界回退 1024） |
| `persistState` | boolean | `false` | 追踪状态是否写盘、会话结束后是否保留 |

出厂 `initialRule`：

```
**
!*.tmp
!*.temp
!.*/**
```

## 追踪规则

- 每个会话一份，存 `<DSH 主目录>/fs-watch/rules/<会话 id>.rule`，不随会话结束删除。
- 写法与 `.gitignore` 相同，语义是**纳入表**：正向命中即纳入，`!` 开头即排除。
- 匹配按「**逐行独立 + 最后命中者胜**」执行，不是 git 的父目录传播语义：每行单独判断，取最后命中那一行的极性；一行是否定，不会连带影响它下面的路径。
- 空规则 = 一条都不纳入。
- 规则只描述工作区内的路径；工作区外的路径不参与规则匹配。
- 首个读规则的动作会惰性创建文件并写入 `initialRule` 原文。

### 已知限制：点目录只排除根下那一层

出厂第四行是 `!.*/**`，它**含分隔符**，`.gitignore` 语义把这种模式锚定在规则文件所在层，所以它只排除工作区根下的点目录（如 `.git/`），**不排除嵌套的点目录**（如 `src/.hidden/`）。

这是库的既定语义，不是实现缺陷；出厂规则文本保持设计原样，是否调整等裁决。

## 状态持久化：需要部署方自己路由

插件本身只声明域，不安装后端。要让追踪状态落 SQLite，在 profile 的 patch 里补两项（`storage-domain` 的 `config` 会被整份替换，所以 `backend` 必须写全）：

```yaml
- insert:
    - name: '@deepseek-ai/dsh-storage-sqlite'
      config:
        path: <DSH 主目录>/fs-watch/watch.db
        journalMode: wal
- id: storage-domain
  name: '@deepseek-ai/dsh-storage-domain'
  config:
    backend: json
    routes:
      fs_watch: sqlite
```

区域名固定为 `fs_watch`。后端会自行创建缺失的目录与数据库文件。

## 限制

- 不监听命令行：命令行与子进程的写入不会被自动纳入追踪，也不解除写锁。
- 不保证完整检测：锁只在轮次边界按扫描结果生效。
- 不跟随符号链接；不做内容比对；不追踪是谁改的。
- 不接管审批与沙箱，只拦 DSH 官方的文件工具。
- 子会话不参与：只有主会话有自己的规则与追踪状态。
- 超限即静音：撞上限会清空追踪并在规则末尾追加 `!**`，之后只有改规则能恢复；删文件、调上限都不恢复。
- 界面不显示命中数、未读数，也不列出被追踪的文件。
- 插件数据目录在 `<DSH 主目录>/fs-watch`，不在工作区内，因此规则文件自身不会被追踪。

## 构建

两个产物、两步构建：

```
tsc -p tsconfig.emit.json      # 1. TypeScript 把标准装饰器降级到 build-tmp/
tsdown -c tsdown.config.ts     # 2. 打包 lib/index.mjs 与 lib/client.bundle.cjs
node scripts/wrap-client.mjs   # 3. 把 client bundle 包进 __ModuleLoader__ 注册
node scripts/clean-build.mjs   # 4. 删掉 build-tmp/
```

`pnpm run build` 就是这四步。

**为什么先 `tsc`**：`@Remote` 是标准方法装饰器，而当前版本的打包器**不转换装饰器**——直接打包会把 `@Remote` 原样留在产物里，任何 JS 引擎都解析不了。TypeScript 自己会把它降级成 `__esDecorate` 助手，所以先让 `tsc` 发一遍，再对该产物打包。

**为什么还要包装**：浏览器侧的产物只能是 `window.__ModuleLoader__.load({ id, factory })` 这种注册形态，而 ESM 的 import 会在脚本加载时执行，不能塞进 factory。因此客户端代码先打成 CommonJS（其中的 `require` 由 factory 的 `require` 解析，只允许 `react` 与 `react/jsx-runtime`），再由脚本套上注册外壳。

冒烟：

```
pnpm run smoke   # 导入 lib/index.mjs 校验导出与默认值，并检查 lib/client.js 的包装外壳
```

## 当前实现状态

**已实现（尚未在真实 DSH 里跑通验证）**

- 九项配置的 schema 与 volatile 引用；出厂值如上表。
- 会话规则文件：按会话 id 的路径解析、惰性创建、原样读写；规则文本的规范化与 SHA-256 哈希。
- 规则匹配封装：逐行独立 + 最后命中者胜；拒绝绝对路径输入。
- 静音用的纯函数：末尾追加 `!**`、幂等、不动已有行（**未接到扫描上**）。
- 变更清单的纯函数：≤5 条逐条渲染，>5 条按文件夹汇总（含排序、只写非零类型、最多 5 个文件夹与尾行）。**未接到注入上**。
- `fs_watch_rule` 工具：`{ action: 'get' | 'set', rules? }` → `{ rules, matched }`；`matched` 目前恒为 `-1`（扫描未实现）。
- 两个技能条目：`dsh-fs-watch`、`dsh-fs-watch-tools`。正文是占位，注册已可用。
- 系统提示词段：按 agent 注册，`name: 'fs-watch'`、`order: 900`。
- 对外服务 `fsWatch`：方法签名已定义，**调用会抛未实现**。
- 右侧栏「追踪规则」面板：读、失焦自动保存、静音提示与「删掉并恢复」；只显示规则与保存状态，不显示任何扫描结果。
- 宿主 `fsWatchRule` Remote 服务（`getRule` / `setRule`）与浏览器端 descriptor 挂载。

**未接线**

- 每回合扫盘与变更判定。
- 「新增 / 更改 / 消失」三源与注入。
- `fs/*` 意图上的写锁。
- 超限静音的实际触发流程（纯函数已就位）。
- 状态持久化的域声明与落盘。
- 插件详情页的自定义设置界面。

**未验证**

- 未在隔离 profile 里安装启动过；上面「已实现」的部分只通过了 `tsc`、单元测试与产物导入冒烟。
- 逐条清单见 [docs/DETAIL.md](docs/DETAIL.md) 的「未验证」段。
