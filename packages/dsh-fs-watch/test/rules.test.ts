import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_RULE_TEXT,
  hashRuleText,
  normalizeRuleText,
  ruleLines,
  stripBom,
  toPosixPath,
  workspaceRelative,
} from '../src/shared/rules'

describe('DEFAULT_RULE_TEXT', () => {
  it('is the four documented factory lines', () => {
    expect(DEFAULT_RULE_TEXT).toBe('**\n!*.tmp\n!*.temp\n!**/.*/**')
  })
})

describe('stripBom', () => {
  it('removes a leading BOM only', () => {
    expect(stripBom('\ufeff**')).toBe('**')
    expect(stripBom('**\ufeff')).toBe('**\ufeff')
    expect(stripBom('')).toBe('')
  })
})

describe('ruleLines', () => {
  it('unifies line endings, trims each line, and drops blanks', () => {
    expect(ruleLines('\ufeff**\r\n  !*.tmp  \r\n\n!**/.*/**\r')).toEqual(['**', '!*.tmp', '!**/.*/**'])
  })

  it('keeps an empty rule set empty', () => {
    expect(ruleLines('')).toEqual([])
    expect(ruleLines('   \r\n\t\n')).toEqual([])
  })
})

describe('normalizeRuleText', () => {
  it('collapses formatting-only differences', () => {
    expect(normalizeRuleText('\ufeff ** \r\n\r\n!*.tmp\r\n')).toBe('**\n!*.tmp')
  })
})

describe('hashRuleText', () => {
  it('ignores BOM, line endings, padding, and blank lines', () => {
    const canonical = '**\n!*.tmp'
    const messy = '\ufeff **\r\n\r\n   !*.tmp   \r\n'
    expect(hashRuleText(messy)).toBe(hashRuleText(canonical))
  })

  it('changes when the effective rules change', () => {
    expect(hashRuleText('**\n!*.tmp')).not.toBe(hashRuleText('**\n!*.temp'))
  })

  it('hashes the empty rule set consistently', () => {
    expect(hashRuleText('')).toBe(hashRuleText('\n \r\n'))
  })
})

describe('toPosixPath', () => {
  it('converts backslashes and leaves forward slashes alone', () => {
    expect(toPosixPath('src\\components\\a.ts')).toBe('src/components/a.ts')
    expect(toPosixPath('src/a.ts')).toBe('src/a.ts')
  })
})

describe('workspaceRelative', () => {
  const root = resolve('fixture-root')

  it('returns a POSIX path inside the root', () => {
    expect(workspaceRelative(root, resolve(root, 'src', 'a.ts'))).toBe('src/a.ts')
    expect(workspaceRelative(root, resolve(root, 'src', 'deep', 'b.ts'))).toBe('src/deep/b.ts')
  })

  it('returns the empty string for the root itself', () => {
    expect(workspaceRelative(root, root)).toBe('')
  })

  it('returns undefined outside the root', () => {
    expect(workspaceRelative(root, resolve(root, '..', 'elsewhere', 'a.ts'))).toBeUndefined()
  })

  it('does not treat a sibling sharing the root prefix as inside', () => {
    expect(workspaceRelative(root, resolve(`${root}-sibling`, 'a.ts'))).toBeUndefined()
  })

  it('honours an explicit case-insensitive comparison', () => {
    const upper = root.toUpperCase()
    const lower = root.toLowerCase()
    if (upper === lower) return
    const inside = join(lower, 'src', 'a.ts')
    expect(workspaceRelative(upper, inside, { caseInsensitive: true })).toBeDefined()
    expect(workspaceRelative(upper, inside, { caseInsensitive: false })).toBeUndefined()
  })
})
