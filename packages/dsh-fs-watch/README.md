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
!**/.*/**
```

## 追踪规则

- 每个会话一份，存 `<DSH 主目录>/fs-watch/rules/<会话 id>.rule`，不随会话结束删除。
- 写法与 `.gitignore` 相同，语义是**纳入表**：正向命中即纳入，`!` 开头即排除。
- 匹配按「**逐行独立 + 最后命中者胜**」执行，不是 git 的父目录传播语义：每行单独判断，取最后命中那一行的极性；一行是否定，不会连带影响它下面的路径。
- 空规则 = 一条都不纳入。
- 规则只描述工作区内的路径；工作区外的路径不参与规则匹配。
- 首个读规则的动作会惰性创建文件并写入 `initialRule` 原文。

### 点目录

出厂第四行是 `!**/.*/**`。开头那个 `**/` 是必要的：含分隔符的模式会被锚定在规则文件所在层，写成 `!.*/**` 只能排到根下的点目录；加上 `**/` 后，任意深度的点目录（`.git/`、`src/.hidden/`、`a/.b/`）都不纳入，而点文件本身（如 `.env`）不受影响。

## 变更注入

注入是一条**独立的上下文记录**，不是聊天消息。插件用 `ctx.systemPrompt.context({ name: 'fs-watch', order: 900, interpolate: false, text })` 注册一个具名 section；agent loop 在**构造请求之前**把所有注册的 context 合成一条 `user` 消息（`source = { kind: 'runtime-context', form: 'snapshot', sections }`），先 `session.append('user/message', …)`，再 `buildRequest`。

因此：

- 它不挂在用户消息上，也不挂在助手消息上，是一条独立记录，**位置在助手回答之前**。
- 我们的内容是其中一个具名 section（`fs-watch`），与 `working-directory:current`、`sandbox:policy`、`harness:source` 等并列；展开这一条时按 section 名区分。
- 去重由 loop 做（sections 深度比较）：内容没变不产生新消息。插件只负责「每轮扫描替换待发内容」。
- `text` 在**一次请求里会被调用多次**（组装一次，之后每次请求尝试前 `refreshContext` 再一次），所以它必须**只读、不消费**待发内容。若在 `text` 里清空，刷新后的快照会覆盖掉刚注入的内容，模型最终看到的是「先前快照不再适用」。

内容一行一条，三列：

```
更改 a.ts  21B->31B  02:19:20->02:45:11
新增 b.ts  新增->31B  新增->02:19:20
移除 c.ts  21B->移除  02:18:20->移除
```

- **路径**：工作区内为相对路径。
- **大小**：`旧->新`，缺失一侧写「新增」或「移除」。
- **时间**：同上；精度按距离现在取——同一天 `HH:mm:ss`，同一年 `MM-DD HH:mm`，跨年 `YYYY-MM-DD HH:mm`。修改时间以**整数毫秒**存储（`Math.trunc`，不是 round/floor）。
- 超过 5 条按文件夹汇总，先一行合计、再每个文件夹一行；汇总里不列大小与时间。
## 状态持久化

默认关。开启后追踪状态写进插件自己的数据库：`<DSH 主目录>/fs-watch/watch.db`，用 Node 内置的 `node:sqlite`，`journal_mode = wal`。**不经过存储枢纽、不需要在 profile 里配置任何后端或路由。**

三张表，都按会话分区：

| 表 | 内容 |
|---|---|
| `tracked` | 会话 id + 相对路径 + size + mtime（整数毫秒） |
| `unread` | 会话 id + 相对路径 |
| `meta` | 会话 id + 规则哈希 |

每轮扫描（含静音）结束后写一次，一个事务：`INSERT OR REPLACE` 当前行，再删掉这一轮消失的行。

任何一步失败（打不开库、读不回、写不进）都会：记一条日志、**自动关掉本次运行的持久化**、并向对话注入一句说明；数据库文件保留在磁盘上，不删除。关掉开关本身也不会删库。

## 限制

- 不监听命令行：命令行与子进程的写入不会被自动纳入追踪，也不解除写锁。
- 不保证完整检测：锁只在轮次边界按扫描结果生效。
- 不跟随符号链接；不做内容比对；不追踪是谁改的。
- 不接管审批与沙箱，只拦 DSH 官方的文件工具。
- 子会话不参与：只有主会话有自己的规则与追踪状态。
- 超限即静音：撞上限会清空追踪并在规则末尾追加 `!**`，之后只有改规则能恢复；删文件、调上限都不恢复。
- 界面不显示命中数、未读数，也不列出被追踪的文件。
- 插件数据目录在 `<DSH 主目录>/fs-watch`，不在工作区内，因此规则文件自身不会被追踪。
- **DSH 没有删除文件工具**：删除只由扫盘发现（作为「消失」事件），锁也就没有删除入口可拦。
- **`apply_patch` 不在写锁覆盖范围内**：它的路径在补丁文本里，不是顶层参数；锁只判 `write` 与 `edit` 的 `file_path`。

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

**已实现，且在隔离 profile 的真机会话里验过加载链路与主要行为**（逐条证据见 [docs/VERIFY.md](docs/VERIFY.md)）：

- 九项配置的 schema 与 volatile 引用；出厂值如上表。
- 会话规则文件：按会话 id 的路径解析、惰性创建、原样读写；规则文本的规范化与 SHA-256 哈希。
- 规则匹配封装：逐行独立 + 最后命中者胜；拒绝绝对路径输入。
- 每回合扫盘（`agent/turn-stopping`，每 turn 一次、边界提交前）：`node:fs` 探针（不跟随符号链接）、主会话状态、变更比对、上限短路。
- 变更注入：`systemPrompt.context` 注册的 `fs-watch` section，每轮扫描替换待发内容，由 loop 合成一条 runtime-context 快照，位置在回答之前。
- 静音流程：先用 `!**` 收窄规则并写盘，再清空两个集合，最后注入说明；写规则失败则整体放弃。
- 写锁：`tools/execute` 上拦 `write` / `edit` 的 `file_path`，命中未读路径时返回逐字拒绝文案且不派发工具本体；写成功后对齐快照并解除未读；**读侧的 `read` / `read_image` 成功一次即解除该路径的未读**。
- 状态持久化：自开 `node:sqlite`（`<DSH 主目录>/fs-watch/watch.db`，WAL），每轮一个事务；失败即降级并向对话说明。
- `fs_watch_rule` 工具：`{ action: 'get' | 'set', rules? }` → `{ rules, matched }`；`matched` 仍恒为 `-1`（未接命中数统计）。
- 两个技能条目：`dsh-fs-watch`（正文按当前九项配置现算）、`dsh-fs-watch-tools`（三类工具声明，目前为空集合，只有官方 `read` 能解锁）。
- 系统提示词段：按 agent 注册，`name: 'fs-watch'`、`order: 900`。
- 对外服务 `fsWatch`：方法签名已定义，**调用会抛未实现**。
- 右侧栏「追踪规则」面板：读、失焦自动保存、静音提示与「删掉并恢复」；不显示任何扫描结果。
- 宿主 `fsWatchRule` Remote 服务（`getRule` / `setRule`）与浏览器端 descriptor 挂载。

**未接线**

- 无。配置视图只挂在**行页面**（`plugins.row.config`，key `dsh-fs-watch#fs-watch`），三组九项，改动即时写回。

### 配置在哪

入口是 **Plugins → 包含的组件 → 文件监听 → 〔配置 文件监听〕**。配置只放在行页面上，不放在包页面：这一行有启用开关，九项设置是「只对这一行有效」的，关掉这行之后它们不再生效；包页面只讲这个插件是什么（README / DETAIL）。

包页面（`plugins.bundle.config`）**不注册任何配置视图**。

**未验证**

- 删除事件（`移除`）在真机上渲染出来的样子。
- 超过 5 条时的文件夹汇总在真机上的样子。
- 持久化失败降级（库打不开时注入的那句说明）的实际观感。
- 静默之后「改规则恢复」的完整流程。
- 子会话跳过在真机上的表现。

细节与已验证据见 [docs/VERIFY.md](docs/VERIFY.md)。
