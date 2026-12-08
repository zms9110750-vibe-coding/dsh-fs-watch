import { describe, expect, it } from 'vitest'
import { renderMainSkillText, renderToolsSkillText } from '../src/shared/skill-text'
import type { MainSkillValues } from '../src/shared/skill-text'

const DEFAULTS: MainSkillValues = {
  autoTrackWrite: true,
  autoTrackRead: false,
  ruleMode: 'scan',
  notifyChanges: true,
  writeLock: true,
  trackLimit: 1024,
  persistState: false,
  initialRule: '**\n!*.tmp\n!*.temp\n!**/.*/**',
  userRulePanel: true,
}

/** The block that follows the current-configuration table. */
function currentConfigPart(text: string): string {
  return text.slice(text.indexOf('## 当前配置'), text.indexOf('## 配置在哪改'))
}

describe('renderMainSkillText: default values', () => {
  const text = renderMainSkillText(DEFAULTS)

  it('renders every current value row', () => {
    expect(text).toContain('| 写工具自动追踪 | 开 |')
    expect(text).toContain('| 读工具自动追踪 | 关 |')
    expect(text).toContain('| 规则模式 | 扫盘 |')
    expect(text).toContain('| 变更通知 | 开 |')
    expect(text).toContain('| 写入锁定 | 开 |')
    expect(text).toContain('| 追踪上限 | 1024 |')
    expect(text).toContain('| 状态持久化 | 关 |')
    expect(text).toContain('| 用户编辑规则 | 开 |')
  })

  it('puts the initial rules in a fenced code block, not a table cell', () => {
    expect(text).toContain('初始规则：\n\n```\n**\n!*.tmp\n!*.temp\n!**/.*/**\n```')
    expect(currentConfigPart(text)).not.toContain('| 初始规则 |')
  })

  it('keeps the fixed prose verbatim', () => {
    expect(text.startsWith('# 文件监听\n\n## 它做什么\n\n')).toBe(true)
    expect(text).toContain('- 变动超过 5 处时不再逐条列，改成按文件夹汇总，例如「监听变化过多。3 新增，2 移除，7 更改。」')
    expect(text).toContain('- 追踪数量超过上限时，会清空全部追踪，并在规则末尾加一行 `!**` 屏蔽规则。')
    expect(text).toContain('| 触发自动追踪的工具 | 写工具/读工具被调用时，目标文件是否自动进追踪 |')
    expect(text).toContain('**写入被拒**：错误说「这个文件自上次追踪以来已经被改变」。')
    expect(text).toContain('4. 还有哪些工具能解锁：加载 dsh-fs-watch-tools。')
    expect(text).toContain('3. 语法和 `.gitignore` 一样，越靠后优先级越高。')
    expect(text.endsWith('- 读过一次不等于永远安全，再被改还是会锁。')).toBe(true)
  })

  it('keeps all six section headings', () => {
    for (const heading of ['## 它做什么', '## 九个配置', '## 当前配置', '## 配置在哪改', '## 被拦住时', '## 常见误解']) {
      expect(text).toContain(heading)
    }
  })
})

describe('renderMainSkillText: alternate values', () => {
  const text = renderMainSkillText({
    autoTrackWrite: false,
    autoTrackRead: false,
    ruleMode: 'filter',
    notifyChanges: false,
    writeLock: false,
    trackLimit: 4096,
    persistState: false,
    initialRule: '',
    userRulePanel: false,
  })

  it('follows every value', () => {
    expect(text).toContain('| 写工具自动追踪 | 关 |')
    expect(text).toContain('| 读工具自动追踪 | 关 |')
    expect(text).toContain('| 规则模式 | 筛选 |')
    expect(text).toContain('| 变更通知 | 关 |')
    expect(text).toContain('| 写入锁定 | 关 |')
    expect(text).toContain('| 追踪上限 | 4096 |')
    expect(text).toContain('| 状态持久化 | 关 |')
    expect(text).toContain('| 用户编辑规则 | 关 |')
    expect(text).not.toContain('| 规则模式 | 扫盘 |')
    expect(text).not.toContain('| 追踪上限 | 1024 |')
  })

  it('renders an empty rules block as an empty fenced block', () => {
    expect(text).toContain('初始规则：\n\n```\n```')
  })

  it('does not repeat the previous values', () => {
    expect(text).not.toContain('**\n!*.tmp')
  })
})

describe('renderToolsSkillText', () => {
  it('renders all three sections with the read tool first', () => {
    const text = renderToolsSkillText({
      track: ['edit', 'write'],
      untrack: ['remove'],
      unlock: ['cat'],
      officialReadTool: 'read',
    })
    expect(text).toBe([
      '# 工具清单',
      '',
      '本插件公开了三类工具登记。除官方工具外，其余来自其他插件自己的声明，',
      '本插件没有验证过；它们失灵时找声明的那个插件。',
      '',
      '## 追踪',
      '',
      '调用后会追踪目标文件的工具：',
      '',
      '- edit',
      '- write',
      '',
      '## 取消追踪',
      '',
      '调用后会让目标文件停止追踪的工具：',
      '',
      '- remove',
      '',
      '## 解锁',
      '',
      '能读到文件内容、从而解除写锁的工具：',
      '',
      '- read',
      '- cat',
      '',
      '命令行不在以上任何一类里：它既不会被追踪，也解除不了写锁。',
    ].join('\n'))
    expect(text.indexOf('- read')).toBeLessThan(text.indexOf('- cat'))
  })

  it('omits an empty section and its heading entirely', () => {
    const text = renderToolsSkillText({
      track: [],
      untrack: ['remove'],
      unlock: [],
      officialReadTool: 'read',
    })
    expect(text).not.toContain('## 追踪')
    expect(text).not.toContain('调用后会追踪目标文件的工具：')
    expect(text).toContain('## 取消追踪')
    expect(text).toContain('- remove')
    expect(text).not.toContain('\n\n\n')
  })

  it('keeps the unlock section while the read tool is available', () => {
    const text = renderToolsSkillText({
      track: ['edit'],
      untrack: [],
      unlock: [],
      officialReadTool: 'read',
    })
    expect(text).toContain('## 解锁')
    expect(text).toContain('能读到文件内容、从而解除写锁的工具：\n\n- read')
    expect(text).not.toContain('## 取消追踪')
  })

  it('renders the short body when nothing is declared', () => {
    const text = renderToolsSkillText({
      track: [],
      untrack: [],
      unlock: [],
      officialReadTool: 'read',
    })
    expect(text).toBe([
      '# 工具清单',
      '',
      '现在没有登记额外的工具。只有官方读工具能解除写锁。',
    ].join('\n'))
  })
})
