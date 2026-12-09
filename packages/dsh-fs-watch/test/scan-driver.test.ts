import { describe, expect, it } from 'vitest'
import { ScanDriver } from '../src/host/scan-driver'
import { MatchBaseline, UnreadSet } from '../src/host/state'
import type { FileProbe, ObservedFile } from '../src/host/probe'
import type { SessionState } from '../src/host/sessions'
import { hashRuleText } from '../src/shared/rules'

const ROOT = '/workspace'
const RULES = '**'
const HASH = hashRuleText(RULES)

/** In-memory probe. */
class FakeProbe implements FileProbe {
  constructor(private readonly files: Map<string, ObservedFile>) {}

  async *listFiles(): AsyncIterable<string> {
    for (const name of [...this.files.keys()].sort()) yield name
  }

  async observe(_root: string, relPath: string): Promise<ObservedFile | null> {
    return this.files.get(relPath) ?? null
  }
}

/** One immutable observation. */
function observed(fingerprint: string, size = 1): ObservedFile {
  return { fingerprint, size }
}

/** A session state with an empty baseline and no tracking. */
function stateOf(): SessionState {
  return {
    tracked: new Map(),
    unread: new UnreadSet(),
    baseline: new MatchBaseline(),
    root: ROOT,
    pending: { events: [], mtimes: new Map() },
    notice: null,
  }
}

describe('ScanDriver.runOnce: first round', () => {
  it('tracks discovered files without marking them unread', async () => {
    const state = stateOf()
    const driver = new ScanDriver(new FakeProbe(new Map([
      ['a.ts', observed('fp-a')],
      ['b.ts', observed('fp-b')],
    ])))
    const result = await driver.runOnce(state, RULES, 10)
    expect(result.events).toMatchObject([])
    expect(result.overflow).toBe(false)
    expect([...state.tracked.keys()]).toEqual(['a.ts', 'b.ts'])
    expect(state.unread.size).toBe(0)
  })
})

describe('ScanDriver.runOnce: incremental rounds', () => {
  it('tracks an addition and leaves it read', async () => {
    const state = stateOf()
    state.tracked.set('a.ts', observed('fp-a'))
    state.baseline.reset(['a.ts'], HASH)
    const driver = new ScanDriver(new FakeProbe(new Map([
      ['a.ts', observed('fp-a')],
      ['b.ts', observed('fp-b')],
    ])))
    const result = await driver.runOnce(state, RULES, 10)
    expect(result.events).toMatchObject([{ kind: 'added', path: 'b.ts', origin: 'scan' }])
    expect(state.tracked.has('b.ts')).toBe(true)
    expect(state.unread.has('b.ts')).toBe(false)
  })

  it('marks a changed file unread and stores the new observation', async () => {
    const state = stateOf()
    state.tracked.set('a.ts', observed('fp-a1'))
    state.baseline.reset(['a.ts'], HASH)
    const driver = new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a2', 9)]])))
    const result = await driver.runOnce(state, RULES, 10)
    expect(result.events).toMatchObject([{ kind: 'changed', path: 'a.ts', origin: 'scan' }])
    expect(state.unread.has('a.ts')).toBe(true)
    expect(state.tracked.get('a.ts')).toEqual(observed('fp-a2', 9))
  })

  it('clears the unread mark when a file disappears', async () => {
    const state = stateOf()
    state.tracked.set('a.ts', observed('fp-a'))
    state.tracked.set('b.ts', observed('fp-b'))
    state.baseline.reset(['a.ts', 'b.ts'], HASH)
    // Both happen to be unread; only the removed one keeps its mark cleared.
    state.unread.add('a.ts')
    state.unread.add('b.ts')
    const driver = new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a')]])))
    const result = await driver.runOnce(state, RULES, 10)
    expect(result.events).toMatchObject([{ kind: 'removed', path: 'b.ts', origin: 'scan' }])
    expect(state.tracked.has('b.ts')).toBe(false)
    expect(state.unread.has('b.ts')).toBe(false)
    expect(state.unread.has('a.ts')).toBe(true)
  })

  it('passes overflow through and keeps what fit', async () => {
    const state = stateOf()
    state.tracked.set('a.ts', observed('fp-a'))
    state.baseline.reset(['a.ts'], HASH)
    const driver = new ScanDriver(new FakeProbe(new Map([
      ['a.ts', observed('fp-a')],
      ['b.ts', observed('fp-b')],
      ['c.ts', observed('fp-c')],
    ])))
    const result = await driver.runOnce(state, RULES, 2)
    expect(result.overflow).toBe(true)
    expect(result.events).toMatchObject([{ kind: 'added', path: 'b.ts', origin: 'scan' }])
    expect([...state.tracked.keys()]).toEqual(['a.ts', 'b.ts'])
  })
})

describe('ScanDriver.observe', () => {
  it('reads one tracked path through the probe', async () => {
    const state = stateOf()
    const driver = new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 4)]])))
    expect(await driver.observe(state, 'a.ts')).toEqual(observed('fp-a', 4))
    expect(await driver.observe(state, 'b.ts')).toBeNull()
  })
})
