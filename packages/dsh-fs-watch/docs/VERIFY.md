# 验收记录

本文档按**真机已有的证据**记录插件在隔离实例里的表现，并列出仍未验到的部分。真机环境：隔离 profile `wtweb`，`X:\dsh_plugin\isolation`，端口 58612。

一句话：**能加载、能注册、能注入、能拦、能解锁、能落盘**已验；**少数边界观感**未验（见末节）。

## 一、加载链路（已验，2026-12-09）

1. 链接安装成功：
   `dsh plugin --profile wtweb add 'file:X:/dsh_plugin/worktrees/dsh-fs-watch/feat-host-impl/packages/dsh-fs-watch'`
   → profile 的 `dependencies` 出现 `dsh-fs-watch`，`dsh.profile.bundles` 出现 `dsh-fs-watch`。
2. `dsh --profile wtweb --dump-config` 的组合结果里出现我们的行：
   ```yaml
   # == dsh-fs-watch
   - id: fs-watch
     name: dsh-fs-watch
     config: {}
   ```
3. `dsh --profile wtweb --port 58612` 启动成功，`GET /` 返回 **HTTP 200**。
4. 服务端 HTML 的 `__DSH_BOOT__` 里包含我们的 client 条目：
   `{"id":"dsh-fs-watch","url":"plugins/??dsh-fs-watch/client.js&rev=…","inject":["@deepseek-ai/dsh-client-ui-sidebar-right","@deepseek-ai/dsh-client-ui-plugin-manager","@deepseek-ai/dsh-api-…"]}`
5. `GET /plugins/??dsh-fs-watch/client.js` 返回 **HTTP 200**，内容以
   `window.__ModuleLoader__.load({ id: "dsh-fs-watch", factory(require) {…})` 开头。

## 二、已验行为（真机会话）

每条写「怎么验的 / 看到什么」。

### 1. 注入时机与独立快照

- **怎么验**：在会话里发消息、改文件、再发消息，导出会话日志看记录顺序与内容。
- **看到什么**：顺序为 `user/message → user/message(runtime-context) → assistant/message`；快照里有一个 section 名为 `fs-watch`，内容形如
  `更改 dsh-watch-probe.txt  31B->41B  02:19:20->02:45:11`。
- **说明**：注入是一条独立的 `user` 消息（`source.kind = 'runtime-context'`，快照形式），在助手回答之前出现，不与任何一方发言混在一起。

### 2. 写锁与「读一次即解除」

- **怎么验**：AI 建文件 → 在编辑器里从外部改它 → 让 AI 再写同一文件；被拒后让 AI 用官方读工具读一次，再写。
- **看到什么**：第一次写入的工具结果 `isError: true`，文案三行逐字（与程序内常量一致）；AI `read` 一次后再写**通过**，文件内容确实被改写。

### 3. 超限静默

- **怎么验**：把「追踪上限」调到 16，构造 25 个被规则纳入的文件，触发下一轮扫盘。
- **看到什么**：会话规则文件末尾出现 `!**`（文件大小 27 → 31 字节）；注入内容换成超限文案，其中上限数字替换为 `16`；追踪与未读被清空。

### 4. 持久化

- **怎么验**：打开「状态持久化」跑出数据后，用真实的 `Persistence.restore(sessionId)` 读回，并与 sqlite 直查对照。
- **看到什么**：`watch.db` 三张表，该会话 `tracked` 68 行、`unread` 1 行（`persist-probe.txt`）、`meta.rule_hash = c488fcf9…`；restore 的返回值与直查逐条一致（含 `size`/`mtimeMs` 的逐字段相等）。
- **补充**：库里两个会话各 68 行，`restore` 只返回本会话的 68 行——分区条件生效。

### 5. 配置页与「追踪上限」交互

- **怎么验**：从包详情页的「配置 文件监听」进入行配置页，逐项点击、拖动、输入。
- **看到什么**：三组八行渲染正常；滑动条是对数刻度（1024 → 位置 750）；拖动 12 步耗时 594 ms 无卡顿，松手只提交一次；数字框改值后失焦，立即 / 250 ms / 2 s 三次采样都显示新值，**无回弹**。

### 6. 配置写回

- **怎么验**：在 UI 里改「追踪上限」，再看 profile 的 `cordis.patch.yml`。
- **看到什么**：`cordis.patch.yml` 里出现对应值——写回走的是宿主配置，不是插件私有存储。

## 三、仍未验

以下是实现已完成、但真机上还没被观察到的部分：

1. 删除事件（`移除`）的渲染——需要外部删掉一个被追踪的文件。
2. 超过 5 条时文件夹汇总的样子——需要一次改动 6 个以上文件。
3. 持久化失败降级：库打不开 / 写不进时注入的那句说明的实际观感。
4. 静默之后「改规则恢复」的完整流程（删掉末尾 `!**` 或在其后写更窄的正向规则）。
5. 子会话跳过在真机上的表现（需要一次真正的子代理会话）。

## 四、重跑与清理

构建（工作目录 `X:\dsh_plugin\worktrees\dsh-fs-watch\feat-host-impl\packages\dsh-fs-watch`）：

```
pnpm install
pnpm test          # 22 files / 265 tests
pnpm run build     # 生成 lib/index.mjs 与 lib/client.js
```

安装 / 启动：

```
dsh plugin --profile wtweb add 'file:X:/dsh_plugin/worktrees/dsh-fs-watch/feat-host-impl/packages/dsh-fs-watch'
$env:DSH_HOME = 'X:\dsh_plugin\isolation'
B:\DeepSeek Harness\0.2.2-rc2\resources\runtime\cli\bin\dsh.cmd --profile wtweb --port 58612
```

`lib/` 不入库，所以改完源码必须重新 build；链接安装不需要重装。

清理：从 profile 里移除 `dsh-fs-watch`；插件数据在 `<DSH 主目录>/fs-watch/`（规则文件与 `watch.db`），不会自动删除。
