import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { MatchBaseline, UnreadSet } from '../src/host/state'
import type { FileProbe, ObservedFile } from '../src/host/probe'
import { ScanDriver } from '../src/host/scan-driver'
import type { SessionState, SessionStates } from '../src/host/sessions'
import { READ_PATH_PARAMETER, alignAfterRead, readPathOf, registerReadTracking } from '../src/host/read-track'
import type { ReadTrackOptions } from '../src/host/read-track'

const ROOT = resolve('read-fixture-root')

/** Probe stub: observations keyed by relative path. */
class StubProbe implements FileProbe {
  readonly observations = new Map<string, ObservedFile>()
  throwOnObserve = false

  async *listFiles(): AsyncIterable<string> {
    for (const name of [...this.observations.keys()].sort()) yield name
  }

  async observe(_root: string, relPath: string): Promise<ObservedFile | null> {
    if (this.throwOnObserve) throw new Error('stat failed')
    return this.observations.get(relPath) ?? null
  }
}

/** A session state with the given unread paths and tracked files. */
function stateOf(unread: readonly string[], tracked: ReadonlyArray<readonly [string, ObservedFile]> = []): SessionState {
  const set = new UnreadSet()
  for (const path of unread) set.add(path)
  return {
    tracked: new Map(tracked),
    unread: set,
    baseline: new MatchBaseline(),
    root: ROOT,
    pending: { events: [] },
    notice: null,
  }
}

/** Fake agent with a session id. */
function agentOf(id: string): Agent {
  return { id, session: { id, header: { cwd: ROOT, delegationDepth: 0 } }, options: {} } as unknown as Agent
}

/** A minimal tool execution as the listener reads it. */
interface FakeExec {
  name: string
  arguments: unknown
  agent?: Agent
}

/** Capture the `tools/execute` listener a registration installs. */
function capture(options: Partial<ReadTrackOptions> & { state?: SessionState; probe?: StubProbe } = {}): {
  listener?: (exec: FakeExec, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult>
  state: SessionState
  probe: StubProbe
} {
  const ref: { listener?: (exec: FakeExec, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult> } = {}
  const ctx = {
    on: (event: string, listener: unknown) => {
      if (event === 'tools/execute') {
        ref.listener = listener as (exec: FakeExec, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult>
      }
      return () => {}
    },
  } as unknown as Context
  const state = options.state ?? stateOf(['a.ts'])
  const probe = options.probe ?? new StubProbe()
  const sessions = { get: (id: string) => (id === 'main' ? state : undefined) } as unknown as SessionStates
  registerReadTracking(ctx, {
    sessions,
    probe,
    autoTrackRead: options.autoTrackRead ?? (() => false),
    log: { debug: () => {} },
  })
  return { ...ref, state, probe }
}

const passthrough: ToolExecutionResult = { isError: false, value: null, content: [{ type: 'text', text: 'ok' }] }
const failure: ToolExecutionResult = { isError: true, error: { message: 'boom' }, content: [] }

describe('readPathOf', () => {
  it('accepts the two file-reading tools', () => {
    expect(readPathOf('read', { file_path: 'a.ts' })).toBe('a.ts')
    expect(readPathOf('read_image', { file_path: 'a.png' })).toBe('a.png')
  })

  it('ignores other tools and malformed arguments', () => {
    expect(readPathOf('write', { file_path: 'a.ts' })).toBeUndefined()
    expect(readPathOf('read', {})).toBeUndefined()
    expect(readPathOf('read', { file_path: '' })).toBeUndefined()
    expect(readPathOf('read', null)).toBeUndefined()
  })

  it('uses the documented parameter name', () => {
    expect(READ_PATH_PARAMETER).toBe('file_path')
  })
})

describe('alignAfterRead', () => {
  it('clears the unread mark', async () => {
    const state = stateOf(['a.ts'])
    const probe = new StubProbe()
    probe.observations.set('a.ts', { size: 2, mtimeMs: 200 })
    await alignAfterRead(probe, state, 'a.ts', false, { debug: () => {} })
    expect(state.unread.has('a.ts')).toBe(false)
  })

  it('refreshes the recorded facts of a tracked path', async () => {
    const state = stateOf(['a.ts'], [['a.ts', { size: 1, mtimeMs: 100 }]])
    const probe = new StubProbe()
    probe.observations.set('a.ts', { size: 2, mtimeMs: 200 })
    await alignAfterRead(probe, state, 'a.ts', false, { debug: () => {} })
    expect(state.tracked.get('a.ts')).toEqual({ size: 2, mtimeMs: 200 })
  })

  it('starts tracking an untracked path only when the switch is on', async () => {
    const probe = new StubProbe()
    probe.observations.set('b.ts', { size: 3, mtimeMs: 300 })

    const off = stateOf([])
    await alignAfterRead(probe, off, 'b.ts', false, { debug: () => {} })
    expect(off.tracked.has('b.ts')).toBe(false)

    const on = stateOf([])
    await alignAfterRead(probe, on, 'b.ts', true, { debug: () => {} })
    expect(on.tracked.get('b.ts')).toEqual({ size: 3, mtimeMs: 300 })
  })

  it('still clears the mark when the file cannot be observed', async () => {
    const state = stateOf(['a.ts'])
    const probe = new StubProbe()
    await alignAfterRead(probe, state, 'a.ts', false, { debug: () => {} })
    expect(state.unread.has('a.ts')).toBe(false)
  })

  it('ignores a path outside the workspace', async () => {
    const state = stateOf(['a.ts'])
    const probe = new StubProbe()
    await alignAfterRead(probe, state, resolve(ROOT, '..', 'outside', 'a.ts'), false, { debug: () => {} })
    expect(state.unread.has('a.ts')).toBe(true)
  })
})

describe('registerReadTracking', () => {
  it('clears the mark after a successful read and never short-circuits', async () => {
    const { listener, state } = capture({ state: stateOf(['a.ts']) })
    const result = await listener?.({ name: 'read', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough))
    expect(result).toBe(passthrough)
    expect(state.unread.has('a.ts')).toBe(false)
  })

  it('keeps the mark when the read failed', async () => {
    const { listener, state } = capture({ state: stateOf(['a.ts']) })
    await listener?.({ name: 'read', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(failure))
    expect(state.unread.has('a.ts')).toBe(true)
  })

  it('does nothing for a non-read tool', async () => {
    const { listener, state } = capture({ state: stateOf(['a.ts']) })
    await listener?.({ name: 'write', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough))
    expect(state.unread.has('a.ts')).toBe(true)
  })

  it('skips an agent without session state', async () => {
    const { listener, state } = capture({ state: stateOf(['a.ts']) })
    await listener?.({ name: 'read', arguments: { file_path: 'a.ts' }, agent: agentOf('child') },
      () => Promise.resolve(passthrough))
    expect(state.unread.has('a.ts')).toBe(true)
  })

  it('absorbs a probe failure without touching the mark', async () => {
    const probe = new StubProbe()
    probe.throwOnObserve = true
    const { listener, state } = capture({ state: stateOf(['a.ts']), probe })
    await expect(listener?.({ name: 'read', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough))).resolves.toBe(passthrough)
    // The mark is cleared first, so a failed stat still releases the lock.
    expect(state.unread.has('a.ts')).toBe(false)
  })

  it('a read followed by an external edit is reported by the next scan', async () => {
    const state = stateOf(['a.ts'], [['a.ts', { size: 1, mtimeMs: 100 }]])
    state.baseline.reset(['a.ts'], 'hash')
    const probe = new StubProbe()
    probe.observations.set('a.ts', { size: 2, mtimeMs: 200 })
    const { listener } = capture({ state, probe })
    await listener?.({ name: 'read', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough))
    expect(state.tracked.get('a.ts')).toEqual({ size: 2, mtimeMs: 200 })

    // The recorded facts were refreshed, so this round sees no change.
    const driver = new ScanDriver(probe)
    const same = await driver.runOnce(state, '**', 10)
    expect(same.events).toEqual([])

    // An external edit after the read is still reported.
    probe.observations.set('a.ts', { size: 3, mtimeMs: 300 })
    const changed = await driver.runOnce(state, '**', 10)
    expect(changed.events).toMatchObject([
      { kind: 'changed', path: 'a.ts', before: { size: 2, mtimeMs: 200 }, after: { size: 3, mtimeMs: 300 } },
    ])
  })
})
