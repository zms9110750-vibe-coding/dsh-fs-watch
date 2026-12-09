import { describe, expect, it } from 'vitest'
import {
  MatchBaseline,
  UnreadSet,
  decideAdd,
  dedupeEvents,
} from '../src/host/state'
import { sameFact } from '../src/host/state'
import type { PendingEvent } from '../src/host/state'

describe('UnreadSet', () => {
  it('reports whether an add was new', () => {
    const unread = new UnreadSet()
    expect(unread.add('/w/a.ts')).toBe(true)
    expect(unread.add('/w/a.ts')).toBe(false)
    expect(unread.size).toBe(1)
  })

  it('tracks presence', () => {
    const unread = new UnreadSet()
    unread.add('/w/a.ts')
    expect(unread.has('/w/a.ts')).toBe(true)
    expect(unread.has('/w/b.ts')).toBe(false)
  })

  it('reports whether a remove found anything', () => {
    const unread = new UnreadSet()
    unread.add('/w/a.ts')
    expect(unread.remove('/w/a.ts')).toBe(true)
    expect(unread.remove('/w/a.ts')).toBe(false)
    expect(unread.size).toBe(0)
  })

  it('lists in code-point order regardless of insertion order', () => {
    const unread = new UnreadSet()
    for (const path of ['/w/b.ts', '/w/A.ts', '/w/a.ts', '/w/c.ts']) unread.add(path)
    expect(unread.list()).toEqual(['/w/A.ts', '/w/a.ts', '/w/b.ts', '/w/c.ts'])
  })

  it('returns a detached array', () => {
    const unread = new UnreadSet()
    unread.add('/w/a.ts')
    const first = unread.list()
    first.push('/w/injected.ts')
    expect(unread.list()).toEqual(['/w/a.ts'])
    expect(unread.size).toBe(1)
  })

  it('clears every mark', () => {
    const unread = new UnreadSet()
    unread.add('/w/a.ts')
    unread.add('/w/b.ts')
    unread.clear()
    expect(unread.size).toBe(0)
    expect(unread.list()).toEqual([])
    expect(unread.has('/w/a.ts')).toBe(false)
  })
})

describe('decideAdd', () => {
  it('adds while there is room, including the exact cap-th slot', () => {
    expect(decideAdd(0, false, 16)).toBe('added')
    expect(decideAdd(15, false, 16)).toBe('added')
  })

  it('overflows one past the cap', () => {
    expect(decideAdd(16, false, 16)).toBe('overflow')
    expect(decideAdd(17, false, 16)).toBe('overflow')
  })

  it('never overflows for a path that is already tracked, even at the cap', () => {
    expect(decideAdd(16, true, 16)).toBe('duplicate')
    expect(decideAdd(0, true, 16)).toBe('duplicate')
  })

  it('treats a zero cap as immediately full', () => {
    expect(decideAdd(0, false, 0)).toBe('overflow')
    expect(decideAdd(0, true, 0)).toBe('duplicate')
  })
})

describe('MatchBaseline', () => {
  it('has no baseline before the first reset', () => {
    const baseline = new MatchBaseline()
    expect(baseline.ready).toBe(false)
    expect(baseline.ruleHash).toBeUndefined()
    expect(baseline.shouldCompare('h1')).toBe(false)
    expect(baseline.diffAdded(['/w/a.ts'])).toEqual([])
  })

  it('becomes ready and remembers its rule hash', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts', '/w/b.ts'], 'h1')
    expect(baseline.ready).toBe(true)
    expect(baseline.ruleHash).toBe('h1')
    expect(baseline.shouldCompare('h1')).toBe(true)
  })

  it('refuses to compare under a different rule hash', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts'], 'h1')
    expect(baseline.shouldCompare('h2')).toBe(false)
  })

  it('diffs against the baseline in code-point order', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts', '/w/b.ts'], 'h1')
    expect(baseline.diffAdded(['/w/d.ts', '/w/b.ts', '/w/c.ts', '/w/a.ts'])).toEqual(['/w/c.ts', '/w/d.ts'])
  })

  it('diffs to nothing once the round matches the baseline', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts', '/w/b.ts'], 'h1')
    expect(baseline.diffAdded(['/w/a.ts', '/w/b.ts'])).toEqual([])
  })

  it('makes the previous round the new baseline on update', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts'], 'h1')
    baseline.update(['/w/a.ts', '/w/b.ts'])
    expect(baseline.diffAdded(['/w/a.ts', '/w/b.ts'])).toEqual([])
    expect(baseline.diffAdded(['/w/a.ts', '/w/b.ts', '/w/c.ts'])).toEqual(['/w/c.ts'])
  })

  it('keeps the rule hash across an update', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts'], 'h1')
    baseline.update(['/w/b.ts'])
    expect(baseline.ruleHash).toBe('h1')
    expect(baseline.shouldCompare('h1')).toBe(true)
  })

  it('replaces both the hits and the rule hash on reset', () => {
    const baseline = new MatchBaseline()
    baseline.reset(['/w/a.ts'], 'h1')
    baseline.reset(['/w/b.ts'], 'h2')
    expect(baseline.shouldCompare('h1')).toBe(false)
    expect(baseline.shouldCompare('h2')).toBe(true)
    expect(baseline.diffAdded(['/w/a.ts', '/w/b.ts'])).toEqual(['/w/a.ts'])
  })
})

describe('dedupeEvents', () => {
  const scan = (path: string): PendingEvent => ({ kind: 'added', path, origin: 'scan', before: null, after: null })
  const report = (path: string): PendingEvent => ({ kind: 'added', path, origin: 'report', before: null, after: null })

  it('keeps the scan event when both sources report the same path', () => {
    const deduped = dedupeEvents([scan('/w/a.ts'), report('/w/a.ts')])
    expect(deduped).toHaveLength(1)
    expect(deduped[0]?.origin).toBe('scan')
  })

  it('lets a later scan beat an earlier report', () => {
    const deduped = dedupeEvents([report('/w/a.ts'), scan('/w/a.ts')])
    expect(deduped).toHaveLength(1)
    expect(deduped[0]?.origin).toBe('scan')
  })

  it('keeps the first event within one origin', () => {
    const first = { kind: 'changed' as const, path: '/w/a.ts', origin: 'report' as const, before: null, after: null }
    const second = { kind: 'removed' as const, path: '/w/a.ts', origin: 'report' as const, before: null, after: null }
    const deduped = dedupeEvents([first, second])
    expect(deduped).toHaveLength(1)
    expect(deduped[0]?.kind).toBe('changed')
  })

  it('keeps the first of two scan events', () => {
    const first = { kind: 'added' as const, path: '/w/a.ts', origin: 'scan' as const, before: null, after: null }
    const second = { kind: 'changed' as const, path: '/w/a.ts', origin: 'scan' as const, before: null, after: null }
    const deduped = dedupeEvents([first, second])
    expect(deduped).toEqual([first])
  })

  it('keeps every distinct path in first-appearance order', () => {
    const deduped = dedupeEvents([
      report('/w/b.ts'),
      scan('/w/a.ts'),
      report('/w/b.ts'),
      scan('/w/c.ts'),
    ])
    expect(deduped.map(event => event.path)).toEqual(['/w/b.ts', '/w/a.ts', '/w/c.ts'])
    expect(deduped.map(event => event.origin)).toEqual(['report', 'scan', 'scan'])
  })

  it('keeps the slot of the first appearance when a scan replaces a report', () => {
    const deduped = dedupeEvents([
      report('/w/a.ts'),
      report('/w/b.ts'),
      scan('/w/a.ts'),
    ])
    expect(deduped.map(event => event.path)).toEqual(['/w/a.ts', '/w/b.ts'])
    expect(deduped.map(event => event.origin)).toEqual(['scan', 'report'])
  })

  it('does not mutate its input', () => {
    const input = [scan('/w/a.ts'), report('/w/a.ts'), report('/w/a.ts')]
    dedupeEvents(input)
    expect(input).toHaveLength(3)
    expect(input[1]?.origin).toBe('report')
  })

  it('returns an empty array for no input', () => {
    expect(dedupeEvents([])).toEqual([])
  })
})

describe('sameFact', () => {
  it('is true when size and modification time agree', () => {
    expect(sameFact({ size: 1, mtimeMs: 2 }, { size: 1, mtimeMs: 2 })).toBe(true)
  })

  it('is false when the size differs', () => {
    expect(sameFact({ size: 1, mtimeMs: 2 }, { size: 2, mtimeMs: 2 })).toBe(false)
  })

  it('is false when the modification time differs', () => {
    expect(sameFact({ size: 1, mtimeMs: 2 }, { size: 1, mtimeMs: 3 })).toBe(false)
  })

  it('does not depend on key order or serialization', () => {
    const left = { size: 1, mtimeMs: 2 }
    const right = { mtimeMs: 2, size: 1 } as { size: number; mtimeMs: number }
    expect(sameFact(left, right)).toBe(true)
  })
})