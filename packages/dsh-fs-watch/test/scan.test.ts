import { describe, expect, it } from 'vitest'
import { runScan } from '../src/host/scan'
import { MatchBaseline } from '../src/host/state'
import type { FileProbe, ObservedFile } from '../src/host/probe'
import { hashRuleText } from '../src/shared/rules'

const ROOT = '/workspace'
const RULES = '**'
const HASH = hashRuleText(RULES)

/** In-memory probe: one map of facts plus an optional separate listing. */
class FakeProbe implements FileProbe {
  constructor(
    private readonly files: Map<string, ObservedFile>,
    private readonly listing?: readonly string[],
  ) {}

  async *listFiles(): AsyncIterable<string> {
    const names = this.listing ?? [...this.files.keys()]
    for (const name of [...names].sort()) yield name
  }

  async observe(_root: string, relPath: string): Promise<ObservedFile | null> {
    return this.files.get(relPath) ?? null
  }
}

/** One immutable observation. */
function observed(fingerprint: string, size?: number): ObservedFile {
  return size === undefined ? { fingerprint } : { fingerprint, size }
}

/** Build the file map from `[path, observation]` pairs. */
function filesOf(entries: readonly (readonly [string, ObservedFile])[]): Map<string, ObservedFile> {
  return new Map(entries)
}

/** A baseline already holding one round of matches under the standard rules. */
function baselineOf(paths: readonly string[], hash: string = HASH): MatchBaseline {
  const baseline = new MatchBaseline()
  baseline.reset(paths, hash)
  return baseline
}

describe('runScan: first round rebuilds silently', () => {
  it('adopts every matched file without reporting additions', async () => {
    const files = filesOf([['a.ts', observed('fp-a')], ['b.ts', observed('fp-b')]])
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(files),
      tracked: new Map(),
      baseline: new MatchBaseline(),
      cap: 10,
    })
    expect(result.events).toMatchObject([])
    expect(result.overflow).toBe(false)
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts', 'b.ts'])
    expect(result.trackedAfter.get('a.ts')).toEqual(observed('fp-a'))
  })

  it('leaves the caller\'s tracked map untouched', async () => {
    const tracked = new Map<string, ObservedFile>()
    await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([['a.ts', observed('fp-a')]])),
      tracked,
      baseline: new MatchBaseline(),
      cap: 10,
    })
    expect(tracked.size).toBe(0)
  })
})

describe('runScan: unchanged round', () => {
  it('reports nothing when rules and fingerprints are unchanged', async () => {
    const files = filesOf([['a.ts', observed('fp-a')], ['b.ts', observed('fp-b')]])
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(files),
      tracked: filesOf([['a.ts', observed('fp-a')], ['b.ts', observed('fp-b')]]),
      baseline: baselineOf(['a.ts', 'b.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([])
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts', 'b.ts'])
  })
})

describe('runScan: one new file', () => {
  it('reports one addition and tracks it', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([
        ['a.ts', observed('fp-a')],
        ['b.ts', observed('fp-b')],
      ])),
      tracked: filesOf([['a.ts', observed('fp-a')]]),
      baseline: baselineOf(['a.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([{ kind: 'added', path: 'b.ts', origin: 'scan' }])
    expect(result.overflow).toBe(false)
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts', 'b.ts'])
  })

  it('skips a file that vanished between listing and observation', async () => {
    const probe = new FakeProbe(filesOf([['a.ts', observed('fp-a')]]), ['a.ts', 'ghost.ts'])
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe,
      tracked: filesOf([['a.ts', observed('fp-a')]]),
      baseline: baselineOf(['a.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([])
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts'])
  })
})

describe('runScan: removal and change', () => {
  it('reports one removal and drops the path', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([['a.ts', observed('fp-a')]])),
      tracked: filesOf([['a.ts', observed('fp-a')], ['b.ts', observed('fp-b')]]),
      baseline: baselineOf(['a.ts', 'b.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([{ kind: 'removed', path: 'b.ts', origin: 'scan' }])
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts'])
  })

  it('reports one change and stores the new observation', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([['a.ts', observed('fp-a2', 12)]])),
      tracked: filesOf([['a.ts', observed('fp-a1', 10)]]),
      baseline: baselineOf(['a.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([{ kind: 'changed', path: 'a.ts', origin: 'scan' }])
    expect(result.trackedAfter.get('a.ts')).toEqual(observed('fp-a2', 12))
  })

  it('reports nothing when only the size differs but the fingerprint matches', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([['a.ts', observed('fp-a', 99)]])),
      tracked: filesOf([['a.ts', observed('fp-a', 10)]]),
      baseline: baselineOf(['a.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([])
    expect(result.trackedAfter.get('a.ts')).toEqual(observed('fp-a', 99))
  })
})

describe('runScan: rule change', () => {
  it('reports no additions and still adopts the new matches', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([
        ['a.ts', observed('fp-a')],
        ['b.ts', observed('fp-b')],
      ])),
      tracked: filesOf([['a.ts', observed('fp-a')]]),
      baseline: baselineOf(['a.ts'], 'stale-fingerprint'),
      cap: 10,
    })
    expect(result.events).toMatchObject([])
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts', 'b.ts'])
  })

  it('honours the rule filter when listing', async () => {
    const rules = '**\n!*.tmp'
    const result = await runScan({
      root: ROOT,
      ruleText: rules,
      probe: new FakeProbe(filesOf([
        ['a.ts', observed('fp-a')],
        ['b.tmp', observed('fp-b')],
      ])),
      tracked: new Map(),
      baseline: new MatchBaseline(),
      cap: 10,
    })
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts'])
  })
})

describe('runScan: cap short-circuit', () => {
  it('stops at the cap without throwing and keeps what fit', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([
        ['a.ts', observed('fp-a')],
        ['b.ts', observed('fp-b')],
        ['c.ts', observed('fp-c')],
      ])),
      tracked: new Map(),
      baseline: new MatchBaseline(),
      cap: 2,
    })
    expect(result.overflow).toBe(true)
    expect(result.events).toMatchObject([])
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts', 'b.ts'])
  })

  it('stops on the first addition past the cap mid-round', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([
        ['a.ts', observed('fp-a')],
        ['b.ts', observed('fp-b')],
        ['c.ts', observed('fp-c')],
        ['d.ts', observed('fp-d')],
      ])),
      tracked: filesOf([['a.ts', observed('fp-a')]]),
      baseline: baselineOf(['a.ts']),
      cap: 2,
    })
    expect(result.overflow).toBe(true)
    // b.ts fits and is reported; c.ts is where the cap is hit, and the round ends there.
    expect(result.events).toMatchObject([{ kind: 'added', path: 'b.ts', origin: 'scan' }])
    expect([...result.trackedAfter.keys()]).toEqual(['a.ts', 'b.ts'])
  })
})

describe('runScan: event order', () => {
  it('emits in path order and never twice for one path', async () => {
    const result = await runScan({
      root: ROOT,
      ruleText: RULES,
      probe: new FakeProbe(filesOf([
        ['a.ts', observed('fp-a2')],
        ['b.ts', observed('fp-b')],
        ['c.ts', observed('fp-c')],
      ])),
      tracked: filesOf([['a.ts', observed('fp-a1')], ['c.ts', observed('fp-c')]]),
      baseline: baselineOf(['c.ts']),
      cap: 10,
    })
    expect(result.events).toMatchObject([
      { kind: 'changed', path: 'a.ts', origin: 'scan' },
      { kind: 'added', path: 'b.ts', origin: 'scan' },
    ])
    expect(result.events.map(event => event.origin)).toEqual(['scan', 'scan'])
    expect(new Set(result.events.map(event => event.path)).size).toBe(result.events.length)
  })
})
