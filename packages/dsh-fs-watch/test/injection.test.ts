import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderInjection } from '../src/shared/injection'
import type { PendingEvent } from '../src/host/state'
import type { FileFact } from '../src/shared/summary'

const ROOT = resolve('fixture-root')

/** Reference instant: 2026-01-02 03:04:05 local time. */
const NOW = new Date(2026, 0, 2, 3, 4, 5).getTime()

/** One side of a change. */
function fact(size: number, mtimeMs: number): FileFact {
  return { size, mtimeMs }
}

/** A changed event with both sides. */
function changed(path: string, before: FileFact, after: FileFact): PendingEvent {
  return { kind: 'changed', path, origin: 'scan', before, after }
}

/** An added event. */
function added(path: string, after: FileFact): PendingEvent {
  return { kind: 'added', path, origin: 'scan', before: null, after }
}

/** A removed event. */
function removed(path: string, before: FileFact): PendingEvent {
  return { kind: 'removed', path, origin: 'scan', before, after: null }
}

describe('renderInjection', () => {
  it('renders nothing for an empty round', () => {
    expect(renderInjection([], { workspaceRoot: ROOT, now: NOW })).toBeNull()
  })

  it('renders before and after for a change', () => {
    const text = renderInjection([changed('a.ts', fact(21, NOW - 3600_000), fact(31, NOW))], {
      workspaceRoot: ROOT,
      now: NOW,
    })
    expect(text).toBe('更改 a.ts  21B->31B  02:04:05->03:04:05')
  })

  it('renders an addition with 新增 on the left', () => {
    const text = renderInjection([added('b.ts', fact(31, NOW))], { workspaceRoot: ROOT, now: NOW })
    expect(text).toBe('新增 b.ts  新增->31B  新增->03:04:05')
  })

  it('renders a removal with 移除 on the right and no stray spaces', () => {
    const text = renderInjection([removed('c.ts', fact(21, NOW))], { workspaceRoot: ROOT, now: NOW })
    expect(text).toBe('移除 c.ts  21B->移除  03:04:05->移除')
    expect(text).not.toContain('  ->')
  })

  it('joins up to five events line by line', () => {
    const text = renderInjection([
      changed('a.ts', fact(1, NOW), fact(2, NOW)),
      added('b.ts', fact(3, NOW)),
    ], { workspaceRoot: ROOT, now: NOW })
    expect(text).toBe([
      '更改 a.ts  1B->2B  03:04:05->03:04:05',
      '新增 b.ts  新增->3B  新增->03:04:05',
    ].join('\n'))
  })

  it('renders nested paths relative to the workspace', () => {
    const text = renderInjection([removed('src/deep/a.ts', fact(1, NOW))], { workspaceRoot: ROOT, now: NOW })
    expect(text).toBe('移除 src/deep/a.ts  1B->移除  03:04:05->移除')
  })

  it('collapses more than five events into a folder summary', () => {
    const events: PendingEvent[] = [
      added('src/a.ts', fact(1, NOW)),
      changed('src/b.ts', fact(1, NOW), fact(2, NOW)),
      changed('src/c.ts', fact(1, NOW), fact(2, NOW)),
      removed('docs/x.md', fact(1, NOW)),
      removed('docs/y.md', fact(1, NOW)),
      changed('docs/z.md', fact(1, NOW), fact(2, NOW)),
    ]
    expect(renderInjection(events, { workspaceRoot: ROOT, now: NOW })).toBe([
      '监听变化过多。1 新增，2 移除，3 更改。',
      '',
      'docs 有 2 移除，1 更改。',
      'src 有 1 新增，2 更改。',
    ].join('\n'))
  })

  it('defaults the reference instant to now', () => {
    // Same-day rendering is stable within this test run; only the shape matters.
    const text = renderInjection([added('a.ts', fact(1, Date.now()))], { workspaceRoot: ROOT })
    expect(text).toMatch(/\n?新增 a\.ts {2}新增->1B {2}新增->\d{2}:\d{2}:\d{2}$/)
  })
})
