import { describe, expect, it } from 'vitest'
import {
  OVER_LIMIT_PLACEHOLDER,
  OVER_LIMIT_TEMPLATE,
  WRITE_LOCKED_MESSAGE,
  renderOverLimitMessage,
} from '../src/shared/messages'

// The expected strings are literals here on purpose: a test that reuses the
// implementation's own constant would pass even after the text drifts.

describe('WRITE_LOCKED_MESSAGE', () => {
  it('is the approved three-line text, character for character', () => {
    expect(WRITE_LOCKED_MESSAGE).toBe(
      '这个文件自上次追踪以来已经被改变。先阅读内容解除写锁定。\n'
      + '用官方阅读工具或加载技能 dsh-fs-watch-tools 查看全部带解除锁定能力的工具。\n'
      + '命令行工具无法追踪和解除锁定。',
    )
  })

  it('has three lines and names the tool-list skill', () => {
    expect(WRITE_LOCKED_MESSAGE.split('\n')).toHaveLength(3)
    expect(WRITE_LOCKED_MESSAGE).toContain('dsh-fs-watch-tools')
    expect(WRITE_LOCKED_MESSAGE.endsWith('命令行工具无法追踪和解除锁定。')).toBe(true)
  })
})

describe('OVER_LIMIT_TEMPLATE', () => {
  it('keeps the cap as the only placeholder', () => {
    expect(OVER_LIMIT_TEMPLATE).toBe(
      '添加一个新的追踪时超过可追踪上限（<配置的上限数量>），现有追踪已清空，追踪规则已屏蔽全部。\n'
      + '使用 fs_watch_rule 更改追踪规则限制在更小区域（规则匹配和git忽略文件规则相同）。\n'
      + '加载技能 dsh-fs-watch 阅读详细信息和插件配置。',
    )
    expect(OVER_LIMIT_TEMPLATE.split(OVER_LIMIT_PLACEHOLDER)).toHaveLength(2)
    expect(OVER_LIMIT_TEMPLATE.match(/</g)).toHaveLength(1)
  })
})

describe('renderOverLimitMessage', () => {
  it('substitutes only the cap', () => {
    expect(renderOverLimitMessage(1024)).toBe(
      '添加一个新的追踪时超过可追踪上限（1024），现有追踪已清空，追踪规则已屏蔽全部。\n'
      + '使用 fs_watch_rule 更改追踪规则限制在更小区域（规则匹配和git忽略文件规则相同）。\n'
      + '加载技能 dsh-fs-watch 阅读详细信息和插件配置。',
    )
  })

  it('leaves the tool and skill names untouched for any cap', () => {
    for (const cap of [16, 4096]) {
      const text = renderOverLimitMessage(cap)
      expect(text).toContain('fs_watch_rule')
      expect(text).toContain('dsh-fs-watch')
      expect(text).toContain(`（${cap}）`)
      expect(text.split('\n')).toHaveLength(3)
    }
  })
})
