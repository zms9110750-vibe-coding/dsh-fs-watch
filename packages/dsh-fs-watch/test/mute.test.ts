import { describe, expect, it } from 'vitest'
import { MUTE_RULE, isMuted, withMuteRule, withoutMuteRule } from '../src/shared/mute'
import { createRuleMatcher } from '../src/shared/rule-matcher'

describe('withMuteRule', () => {
  it('appends the mute rule to an empty rule set', () => {
    expect(withMuteRule('')).toBe(MUTE_RULE)
    expect(withMuteRule('   \n\r\n')).toBe(MUTE_RULE)
  })

  it('appends the mute rule at the end of existing rules', () => {
    expect(withMuteRule('**\n!*.tmp')).toBe('**\n!*.tmp\n!**')
  })

  it('does not rewrite a rule set whose last line is already the mute rule', () => {
    const already = '**\n!*.tmp\n!**'
    expect(withMuteRule(already)).toBe(already)
    // Trailing whitespace after the mute line is preserved verbatim.
    const padded = '**\n!**\n\n'
    expect(withMuteRule(padded)).toBe(padded)
  })

  it('is idempotent', () => {
    const once = withMuteRule('**')
    expect(withMuteRule(once)).toBe(once)
    expect(withMuteRule(withMuteRule(once))).toBe(once)
  })

  it('appends again when the mute rule is present but not last', () => {
    // Only the last line wins, so a quieter pattern written after `!**` must
    // still be followed by the mute rule.
    expect(withMuteRule('**\n!**\n!*.tmp')).toBe('**\n!**\n!*.tmp\n!**')
  })
})

describe('withoutMuteRule', () => {
  it('drops the trailing mute line and keeps everything above it', () => {
    expect(withoutMuteRule('**\n!*.tmp\n!**')).toBe('**\n!*.tmp')
  })

  it('handles a rule set that is only the mute line', () => {
    expect(withoutMuteRule('!**')).toBe('')
  })

  it('ignores trailing blank lines when locating the mute line', () => {
    expect(withoutMuteRule('**\n!**\n\n')).toBe('**')
  })

  it('leaves an unmuted rule set untouched', () => {
    expect(withoutMuteRule('**\n!*.tmp')).toBe('**\n!*.tmp')
    expect(withoutMuteRule('')).toBe('')
  })

  it('keeps rules written after the mute line', () => {
    expect(withoutMuteRule('**\n!**\n!*.tmp\n!**')).toBe('**\n!**\n!*.tmp')
  })

  it('unmutes the matcher again', () => {
    const muted = createRuleMatcher(withMuteRule('**'))
    expect(muted.matches('a.ts')).toBe(false)
    const restored = createRuleMatcher(withoutMuteRule(withMuteRule('**')))
    expect(restored.matches('a.ts')).toBe(true)
  })
})

describe('isMuted', () => {
  it('reports the mute state of the last significant line only', () => {
    expect(isMuted('')).toBe(false)
    expect(isMuted('**')).toBe(false)
    expect(isMuted('**\n!**')).toBe(true)
    expect(isMuted('**\n!**\n!*.tmp')).toBe(false)
  })
})

describe('muting drives the matcher', () => {
  it('includes nothing once muted', () => {
    const matcher = createRuleMatcher(withMuteRule('**'))
    expect(matcher.matches('a.ts')).toBe(false)
    expect(matcher.matches('src/deep/b.ts')).toBe(false)
  })

  it('is restored by writing a narrower pattern after the mute rule', () => {
    const matcher = createRuleMatcher(`${withMuteRule('**')}\nsrc/**`)
    expect(matcher.matches('src/a.ts')).toBe(true)
    expect(matcher.matches('lib/a.ts')).toBe(false)
  })
})
