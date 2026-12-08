/**
 * Renderers for the two skill bodies.
 *
 * The prose is fixed; only the current values and the declared tool names are
 * variable. Everything comes in as an argument — no Config read, no service
 * lookup — so a provider can call these on every load with whatever is current,
 * and a test can call them with anything.
 *
 * Two shapes are deliberate:
 * - The initial rules are a fenced code block rather than a table cell, because
 *   a multi-line rule set cannot live inside a Markdown row and still be
 *   copy-pasteable.
 * - Empty tool groups drop their whole section (heading included), so the body
 *   never shows an empty list under a heading that promises one.
 * @module dsh-fs-watch/shared/skill-text
 */

import type { RuleMode } from '../config'

/** Current values the main skill body shows. */
export interface MainSkillValues {
  /** Whether writing tools auto-track their target. */
  readonly autoTrackWrite: boolean
  /** Whether reading tools auto-track their target. */
  readonly autoTrackRead: boolean
  /** Which behavior the rules drive. */
  readonly ruleMode: RuleMode
  /** Whether detected changes are injected. */
  readonly notifyChanges: boolean
  /** Whether a changed file blocks writes. */
  readonly writeLock: boolean
  /** Configured tracking cap. */
  readonly trackLimit: number
  /** Whether tracking state is persisted. */
  readonly persistState: boolean
  /** Rules a new session starts with. */
  readonly initialRule: string
  /** Whether the rule-editing panel is offered. */
  readonly userRulePanel: boolean
}

/** Declared tools per kind, plus the harness read tool's name. */
export interface ToolSkillGroups {
  /** Tools whose call makes its target worth tracking. */
  readonly track: readonly string[]
  /** Tools whose call should stop tracking its target. */
  readonly untrack: readonly string[]
  /** Tools that return file content and therefore release the write lock. */
  readonly unlock: readonly string[]
  /** The harness read tool, always listed first under "unlock". */
  readonly officialReadTool: string
}

/** `开` / `关` for a boolean setting. */
function onOff(value: boolean): string {
  return value ? '开' : '关'
}

/** `扫盘` / `筛选` for the rule mode. */
function modeLabel(mode: RuleMode): string {
  return mode === 'scan' ? '扫盘' : '筛选'
}

/** Join blocks with exactly one blank line between them. */
function joinBlocks(blocks: readonly (readonly string[])[]): string {
  const lines: string[] = []
  for (const block of blocks) {
    if (block.length === 0) continue
    if (lines.length > 0) lines.push('')
    lines.push(...block)
  }
  return lines.join('\n')
}

/**
 * Render the main skill body for the given current values.
 * @param values - the nine current settings.
 * @returns the complete `dsh-fs-watch` body.
 */
export function renderMainSkillText(values: MainSkillValues): string {
  const initialRuleLines = values.initialRule.length === 0
    ? []
    : values.initialRule.split('\n')
  return joinBlocks([
    ['# 文件监听'],
    [
      '## 它做什么',
      '',
      '- 按追踪规则扫工作区，加上被写工具或读工具碰过的文件，一起放进「追踪」。',
      '- 追踪中的文件一旦变动，会把变更清单注入对话（路径、修改时间、大小）。',
      '- 变动超过 5 处时不再逐条列，改成按文件夹汇总，例如「监听变化过多。3 新增，2 移除，7 更改。」',
      '- 追踪中的文件在你读过之后又变过，写入会被拒绝，必须重新读一次。',
      '- 追踪数量超过上限时，会清空全部追踪，并在规则末尾加一行 `!**` 屏蔽规则。',
    ],
    [
      '## 九个配置',
      '',
      '| 项 | 管什么 |',
      '|---|---|',
      '| 触发自动追踪的工具 | 写工具/读工具被调用时，目标文件是否自动进追踪 |',
      '| 规则模式 | 扫盘：每回合按规则扫工作区；筛选：规则只过滤碰过的文件 |',
      '| 变更通知 | 有变动时是否把清单注入对话 |',
      '| 写入锁定 | 变动过的文件是否拒绝写入 |',
      '| 追踪上限 | 本会话最多追踪多少个文件 |',
      '| 状态持久化 | 追踪状态是否写盘、会话结束后是否保留 |',
      '| 初始规则 | 新会话拿到的规则；不影响已有会话 |',
      '| 用户编辑规则 | 右侧工作区是否提供规则编辑面板 |',
    ],
    [
      '## 当前配置',
      '',
      '| 项 | 当前值 |',
      '|---|---|',
      `| 写工具自动追踪 | ${onOff(values.autoTrackWrite)} |`,
      `| 读工具自动追踪 | ${onOff(values.autoTrackRead)} |`,
      `| 规则模式 | ${modeLabel(values.ruleMode)} |`,
      `| 变更通知 | ${onOff(values.notifyChanges)} |`,
      `| 写入锁定 | ${onOff(values.writeLock)} |`,
      `| 追踪上限 | ${values.trackLimit} |`,
      `| 状态持久化 | ${onOff(values.persistState)} |`,
      `| 用户编辑规则 | ${onOff(values.userRulePanel)} |`,
    ],
    ['初始规则：', '', '```', ...initialRuleLines, '```'],
    [
      '## 配置在哪改',
      '',
      '- 插件页面的设置里：变更通知、写入锁定、追踪上限、持久化，以及读写工具是否自动追踪。',
      '- 追踪规则：右侧工作区面板里改，或用工具改。',
      '- 面板里改规则不会立刻重新追踪，等下一回合扫描；用工具改会当场告诉你命中多少个文件。',
    ],
    [
      '## 被拦住时',
      '',
      '**写入被拒**：错误说「这个文件自上次追踪以来已经被改变」。',
      '',
      '1. 读那个文件（错误里给了路径），读完就能写。',
      '2. 读不了它（二进制、超大、没权限）就别用它来写。',
      '3. 命令行不能解除锁定，换工具硬写也一样。',
      '4. 还有哪些工具能解锁：加载 dsh-fs-watch-tools。',
      '',
      '**追踪超限**：错误说超出了可追踪上限。',
      '',
      '1. 追踪已清空，规则末尾多了一行 `!**`。',
      '2. 改规则收窄：删掉那一行，或在它后面写上真正关心的路径。',
      '3. 语法和 `.gitignore` 一样，越靠后优先级越高。',
      '4. 只调上限或删文件不会恢复，必须改一次规则。',
    ],
    [
      '## 常见误解',
      '',
      '- 锁不是权限，它只说明文件变了，读一次就解除。',
      '- 命令行改的东西落在追踪范围内照样会被发现。',
      '- 读过一次不等于永远安全，再被改还是会锁。',
    ],
  ])
}

/** Body used when no tool of any kind is declared. */
const TOOLS_SKILL_EMPTY_BODY = [
  '# 工具清单',
  '',
  '现在没有登记额外的工具。只有官方读工具能解除写锁。',
]

/**
 * Render the tool-list skill body.
 *
 * `追踪` and `取消追踪` appear only when that kind has declarations. `解锁`
 * always appears in the non-empty form because the harness read tool is itself
 * an unlock-capable tool, and it is listed first.
 * @param groups - declared tools per kind plus the harness read tool's name.
 * @returns the complete `dsh-fs-watch-tools` body.
 */
export function renderToolsSkillText(groups: ToolSkillGroups): string {
  const hasAny = groups.track.length > 0 || groups.untrack.length > 0 || groups.unlock.length > 0
  if (!hasAny) return TOOLS_SKILL_EMPTY_BODY.join('\n')

  const blocks: string[][] = [
    ['# 工具清单'],
    [
      '本插件公开了三类工具登记。除官方工具外，其余来自其他插件自己的声明，',
      '本插件没有验证过；它们失灵时找声明的那个插件。',
    ],
  ]
  if (groups.track.length > 0) {
    blocks.push([
      '## 追踪',
      '',
      '调用后会追踪目标文件的工具：',
      '',
      ...groups.track.map(name => `- ${name}`),
    ])
  }
  if (groups.untrack.length > 0) {
    blocks.push([
      '## 取消追踪',
      '',
      '调用后会让目标文件停止追踪的工具：',
      '',
      ...groups.untrack.map(name => `- ${name}`),
    ])
  }
  blocks.push([
    '## 解锁',
    '',
    '能读到文件内容、从而解除写锁的工具：',
    '',
    `- ${groups.officialReadTool}`,
    ...groups.unlock.map(name => `- ${name}`),
  ])
  blocks.push(['命令行不在以上任何一类里：它既不会被追踪，也解除不了写锁。'])
  return joinBlocks(blocks)
}
