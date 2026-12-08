// The rule mapping, asserted against the line-by-line algorithm plus the
// measured behavior of `ignore@7.0.17` for one line at a time.
//
// Note the one case where the measured result differs from the design's intent:
// `!.*/**` contains a separator, and gitignore anchors a pattern that contains a
// separator to the root of the rule file. So it excludes `.git/...` but not
// `src/.hidden/...`. See the report for the open question; the factory rule text
// is frozen by decision, so this file records the actual behavior.
import { describe, expect, it } from 'vitest'
import { createRuleMatcher } from '../src/shared/rule-matcher'
import { DEFAULT_RULE_TEXT } from '../src/shared/rules'

describe('createRuleMatcher: inclusion table semantics', () => {
  it('includes nothing when the rule set is empty', () => {
    const matcher = createRuleMatcher('')
    expect(matcher.ruleCount).toBe(0)
    expect(matcher.matches('a.ts')).toBe(false)
    expect(matcher.matches('src/a.ts')).toBe(false)
  })

  it('includes every path in the workspace for **', () => {
    const matcher = createRuleMatcher('**')
    expect(matcher.matches('a.ts')).toBe(true)
    expect(matcher.matches('src/a.ts')).toBe(true)
    expect(matcher.matches('src/deep/b.ts')).toBe(true)
    expect(matcher.matches('.git/config')).toBe(true)
  })

  it('excludes temp files at any depth with !*.tmp', () => {
    const matcher = createRuleMatcher('**\n!*.tmp')
    expect(matcher.matches('a.tmp')).toBe(false)
    expect(matcher.matches('src/a.tmp')).toBe(false)
    expect(matcher.matches('src/deep/b.tmp')).toBe(false)
    expect(matcher.matches('src/a.ts')).toBe(true)
  })

  it('excludes dot-directories at the workspace root with !.*/**', () => {
    const matcher = createRuleMatcher('**\n!.*/**')
    expect(matcher.matches('.git/config')).toBe(false)
    expect(matcher.matches('src/b.ts')).toBe(true)
  })

  it('leaves nested dot-directories included (anchored pattern)', () => {
    // `.*/**` contains a separator, so gitignore anchors it to the root: it does
    // not reach `src/.hidden`. Recorded here instead of the intended result.
    const matcher = createRuleMatcher('**\n!.*/**')
    expect(matcher.matches('src/.hidden/b.ts')).toBe(true)
  })

  it('excludes everything once !** is last', () => {
    const matcher = createRuleMatcher('**\n!**')
    expect(matcher.matches('a.ts')).toBe(false)
    expect(matcher.matches('src/deep/a.ts')).toBe(false)
  })

  it('restores narrower paths written after !**', () => {
    const matcher = createRuleMatcher('**\n!**\nsrc/**')
    expect(matcher.matches('src/a.ts')).toBe(true)
    expect(matcher.matches('lib/a.ts')).toBe(false)
  })

  it('lets the last matching line decide', () => {
    const matcher = createRuleMatcher('**\n!src/**\nsrc/keep/**')
    expect(matcher.matches('src/keep/a.ts')).toBe(true)
    expect(matcher.matches('src/other/a.ts')).toBe(false)
    expect(matcher.matches('src/a.ts')).toBe(false)
  })

  it('lets a later positive pattern win', () => {
    const matcher = createRuleMatcher('**\n!*.tmp\na.tmp')
    expect(matcher.matches('a.tmp')).toBe(true)
    expect(matcher.matches('b.tmp')).toBe(false)
  })

  it('applies the factory rules exactly as measured', () => {
    const matcher = createRuleMatcher(DEFAULT_RULE_TEXT)
    expect(matcher.matches('src/index.ts')).toBe(true)
    expect(matcher.matches('a.tmp')).toBe(false)
    expect(matcher.matches('src/a.tmp')).toBe(false)
    expect(matcher.matches('a.temp')).toBe(false)
    expect(matcher.matches('src/a.temp')).toBe(false)
    expect(matcher.matches('.git/HEAD')).toBe(false)
    expect(matcher.matches('node_modules/pkg/index.js')).toBe(true)
  })

  it('ignores a bare negation line with no pattern', () => {
    const matcher = createRuleMatcher('**\n!\n')
    expect(matcher.ruleCount).toBe(1)
    expect(matcher.matches('a.ts')).toBe(true)
  })
})

describe('createRuleMatcher: input contract', () => {
  it('tolerates a leading ./ and Windows separators', () => {
    const matcher = createRuleMatcher('**')
    expect(matcher.matches('./src/a.ts')).toBe(true)
    expect(matcher.matches('src\\a.ts')).toBe(true)
  })

  it('never includes the workspace root itself', () => {
    const matcher = createRuleMatcher('**')
    expect(matcher.matches('')).toBe(false)
  })

  it('rejects an absolute path', () => {
    const matcher = createRuleMatcher('**')
    expect(() => matcher.matches('/workspace/src/a.ts')).toThrow(/workspace-relative/)
    expect(() => matcher.matches('C:\\workspace\\src\\a.ts')).toThrow(/workspaceRelative/)
  })

  it('keeps the original rule text and significant line count', () => {
    const matcher = createRuleMatcher('\ufeff**\r\n\r\n!*.tmp\r\n')
    expect(matcher.ruleText).toBe('\ufeff**\r\n\r\n!*.tmp\r\n')
    expect(matcher.ruleCount).toBe(2)
  })
})
