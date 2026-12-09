import { writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MatchBaseline, UnreadSet, sameFact } from '../src/host/state'
import type { SavableState } from '../src/host/store'
import { PERSIST_FAILED_MESSAGE, Persistence, WatchStore } from '../src/host/store'
import { watchDbPath } from '../src/host/paths'

let dir = ''

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fs-watch-store-'))
})

afterEach(async () => {
  if (dir !== '') await rm(dir, { recursive: true, force: true })
})

/** One savable state with the given tracked entries and unread paths. */
function stateOf(
  tracked: ReadonlyArray<readonly [string, { size: number; mtimeMs: number }]>,
  unread: readonly string[],
  ruleHash = 'hash-1',
): SavableState {
  const unreadSet = new UnreadSet()
  for (const path of unread) unreadSet.add(path)
  const baseline = new MatchBaseline()
  baseline.reset([], ruleHash)
  return { tracked: new Map(tracked), unread: unreadSet, baseline }
}

describe('watchDbPath', () => {
  it('defaults to the plugin data directory and accepts an explicit one', () => {
    expect(watchDbPath()).toMatch(/fs-watch[\\/]watch\.db$/)
    expect(watchDbPath(dir)).toBe(join(dir, 'watch.db'))
  })
})

describe('WatchStore', () => {
  it('round-trips one session', () => {
    const store = new WatchStore(watchDbPath(dir))
    store.save('s1', stateOf([['a.ts', { size: 1, mtimeMs: 2 }]], ['a.ts']))
    const loaded = store.load('s1')
    expect([...loaded.tracked.entries()]).toEqual([['a.ts', { size: 1, mtimeMs: 2 }]])
    expect([...loaded.unread]).toEqual(['a.ts'])
    expect(loaded.ruleHash).toBe('hash-1')
    store.close()
  })

  it('round-trips a modification time unchanged, so sameFact still holds', () => {
    const mtimeMs = 1796845201706
    const store = new WatchStore(watchDbPath(dir))
    store.save('s1', stateOf([['a.ts', { size: 71, mtimeMs }]], []))
    const restored = store.load('s1').tracked.get('a.ts')
    expect(restored).toEqual({ size: 71, mtimeMs })
    expect(restored === undefined ? false : sameFact({ size: 71, mtimeMs }, restored)).toBe(true)
    store.close()
  })

  it('keeps sessions isolated', () => {
    const store = new WatchStore(watchDbPath(dir))
    store.save('s1', stateOf([['a.ts', { size: 1, mtimeMs: 1 }]], ['a.ts']))
    store.save('s2', stateOf([['b.ts', { size: 2, mtimeMs: 2 }]], []))
    expect([...store.load('s1').tracked.keys()]).toEqual(['a.ts'])
    expect([...store.load('s2').tracked.keys()]).toEqual(['b.ts'])
    expect([...store.load('s2').unread]).toEqual([])
    store.close()
  })

  it('replaces a session on a later save, dropping rows that disappeared', () => {
    const store = new WatchStore(watchDbPath(dir))
    store.save('s1', stateOf([
      ['a.ts', { size: 1, mtimeMs: 1 }],
      ['b.ts', { size: 2, mtimeMs: 2 }],
    ], ['a.ts', 'b.ts']))
    store.save('s1', stateOf([['a.ts', { size: 3, mtimeMs: 3 }]], []))
    const loaded = store.load('s1')
    expect([...loaded.tracked.keys()]).toEqual(['a.ts'])
    expect([...loaded.unread]).toEqual([])
    expect(loaded.tracked.get('a.ts')).toEqual({ size: 3, mtimeMs: 3 })
    store.close()
  })

  it('returns an empty state for an unknown session', () => {
    const store = new WatchStore(watchDbPath(dir))
    const loaded = store.load('nobody')
    expect(loaded.tracked.size).toBe(0)
    expect(loaded.unread.size).toBe(0)
    expect(loaded.ruleHash).toBeUndefined()
    store.close()
  })
})

describe('Persistence', () => {
  const silent = { debug: () => {} }

  it('stays inert while the switch is off and writes nothing', () => {
    const file = watchDbPath(dir)
    const persistence = new Persistence({ enabled: () => false, file, log: silent })
    persistence.save('s1', stateOf([['a.ts', { size: 1, mtimeMs: 1 }]], []))
    expect(persistence.active).toBe(false)
    expect(persistence.takeFailure()).toBeUndefined()
    // The switch was off, so no database was created: opening now starts empty.
    const store = new WatchStore(file)
    expect(store.load('s1').tracked.size).toBe(0)
    store.close()
    persistence.close()
  })

  it('round-trips through the wrapper', () => {
    const persistence = new Persistence({ enabled: () => true, file: watchDbPath(dir), log: silent })
    persistence.save('s1', stateOf([['a.ts', { size: 5, mtimeMs: 5 }]], ['a.ts']))
    const restored = persistence.restore('s1')
    expect(restored?.tracked.get('a.ts')?.size).toBe(5)
    expect([...(restored?.unread ?? [])]).toEqual(['a.ts'])
    persistence.close()
  })

  it('degrades once on a save failure and reports one sentence', () => {
    // A regular file where a directory is needed makes opening fail.
    const blocked = join(dir, 'blocked')
    writeFileSync(blocked, 'not a directory')
    const persistence = new Persistence({
      enabled: () => true,
      file: join(blocked, 'watch.db'),
      log: silent,
    })
    persistence.save('s1', stateOf([], []))
    expect(persistence.active).toBe(false)
    expect(persistence.takeFailure()).toBe(PERSIST_FAILED_MESSAGE)
    // Reported once; later calls stay silent and keep the switch off.
    expect(persistence.takeFailure()).toBeUndefined()
    persistence.save('s1', stateOf([], []))
    expect(persistence.takeFailure()).toBeUndefined()
    expect(persistence.restore('s1')).toBeUndefined()
  })

  it('leaves the database file on disk when closed', () => {
    const file = watchDbPath(dir)
    const persistence = new Persistence({ enabled: () => true, file, log: silent })
    persistence.save('s1', stateOf([['a.ts', { size: 1, mtimeMs: 1 }]], []))
    persistence.close()
    expect(() => new WatchStore(file).close()).not.toThrow()
  })
})
