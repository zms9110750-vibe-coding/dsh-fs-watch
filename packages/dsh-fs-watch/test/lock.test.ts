import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionFailure, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  LOCKED_PATH_PARAMETER,
  LOCKED_TOOL_NAMES,
  decideWriteLock,
  lockedPaths,
  registerWriteLock,
  workspacePathOf,
  writeLockResult,
} from '../src/host/lock'
import type { FileProbe, ObservedFile } from '../src/host/probe'
import type { SessionState, SessionStates } from '../src/host/sessions'
import { MatchBaseline, UnreadSet } from '../src/host/state'
import { WRITE_LOCKED_MESSAGE } from '../src/shared/messages'

const ROOT = resolve('lock-fixture-root')

/** A session state whose unread set holds the given relative paths. */
function stateWithUnread(paths: readonly string[]): SessionState {
  const unread = new UnreadSet()
  for (const path of paths) unread.add(path)
  return {
    tracked: new Map(),
    unread,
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

/** Probe stub: observations keyed by relative path. */
class StubProbe implements FileProbe {
  readonly observations = new Map<string, ObservedFile>()

  async *listFiles(): AsyncIterable<string> {
    for (const name of [...this.observations.keys()].sort()) yield name
  }

  async observe(_root: string, relPath: string): Promise<ObservedFile | null> {
    return this.observations.get(relPath) ?? null
  }
}

/** Options for one capture. */
interface CaptureOptions {
  autoTrackWrite?: () => boolean
  probe?: StubProbe
  state?: SessionState
  enabled?: () => boolean
}

/** Capture the `tools/execute` listener a registration installs. */
function capture(options: CaptureOptions = {}): {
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
  const state = options.state ?? stateWithUnread(['a.ts'])
  const probe = options.probe ?? new StubProbe()
  const sessions = { get: (id: string) => (id === 'main' ? state : undefined) } as unknown as SessionStates
  registerWriteLock(ctx, {
    sessions,
    probe,
    enabled: options.enabled ?? (() => true),
    autoTrackWrite: options.autoTrackWrite ?? (() => true),
    log: { debug: () => {} },
  })
  return { ...ref, state, probe }
}

/** The pass-through result a fake `next()` returns. */
const passthrough: ToolExecutionResult = { isError: false, value: null, content: [] }

describe('lockedPaths', () => {
  it('reads the file_path argument of a gated tool', () => {
    expect(lockedPaths('write', { [LOCKED_PATH_PARAMETER]: '/w/a.ts' })).toEqual(['/w/a.ts'])
    expect(lockedPaths('edit', { file_path: 'src/a.ts' })).toEqual(['src/a.ts'])
  })

  it('ignores every other tool', () => {
    expect(LOCKED_TOOL_NAMES).toEqual(['write', 'edit'])
    expect(lockedPaths('read', { file_path: '/w/a.ts' })).toEqual([])
    expect(lockedPaths('apply_patch', { file_path: '/w/a.ts' })).toEqual([])
    expect(lockedPaths('bash', { file_path: '/w/a.ts' })).toEqual([])
  })

  it('ignores missing or non-string arguments', () => {
    expect(lockedPaths('write', {})).toEqual([])
    expect(lockedPaths('write', { file_path: 42 })).toEqual([])
    expect(lockedPaths('write', null)).toEqual([])
    expect(lockedPaths('write', 'nonsense')).toEqual([])
  })
})

describe('workspacePathOf', () => {
  it('accepts a relative path as written, POSIX-normalized', () => {
    expect(workspacePathOf(ROOT, 'src/a.ts')).toBe('src/a.ts')
    expect(workspacePathOf(ROOT, './src/a.ts')).toBe('src/a.ts')
    expect(workspacePathOf(ROOT, 'src\\a.ts')).toBe('src/a.ts')
  })

  it('relativizes an absolute path inside the workspace', () => {
    expect(workspacePathOf(ROOT, resolve(ROOT, 'src', 'a.ts'))).toBe('src/a.ts')
  })

  it('reports nothing for a path outside the workspace', () => {
    expect(workspacePathOf(ROOT, resolve(ROOT, '..', 'outside', 'a.ts'))).toBeUndefined()
    expect(workspacePathOf(ROOT, '..\\outside\\a.ts')).toBeUndefined()
  })
})

describe('decideWriteLock', () => {
  it('blocks a path the model has not read since it changed', () => {
    expect(decideWriteLock(stateWithUnread(['a.ts']), 'a.ts')).toBe('block')
    expect(decideWriteLock(stateWithUnread(['a.ts']), './a.ts')).toBe('block')
    expect(decideWriteLock(stateWithUnread(['src/a.ts']), 'src\\a.ts')).toBe('block')
  })

  it('allows a path that is not unread', () => {
    expect(decideWriteLock(stateWithUnread(['b.ts']), 'a.ts')).toBe('allow')
    expect(decideWriteLock(stateWithUnread([]), 'a.ts')).toBe('allow')
  })

  it('allows an absolute path outside the workspace: the unread set never holds one', () => {
    expect(decideWriteLock(stateWithUnread(['a.ts']), resolve(ROOT, '..', 'outside', 'a.ts'))).toBe('allow')
  })
})

describe('writeLockResult', () => {
  it('carries the approved wording verbatim in its model-facing content', () => {
    const result: ToolExecutionFailure = writeLockResult()
    expect(result.isError).toBe(true)
    expect(result.content).toEqual([{ type: 'text', text: WRITE_LOCKED_MESSAGE }])
    expect(result.error.message).toBe(WRITE_LOCKED_MESSAGE)
  })
})

describe('registerWriteLock (tools/execute wiring)', () => {
  it('blocks a gated tool on an unread path without dispatching the body', async () => {
    const { listener } = capture({ state: stateWithUnread(['a.ts']) })
    let dispatched = false
    const result = await listener?.(
      { name: 'write', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => { dispatched = true; return Promise.resolve(passthrough) },
    )
    expect(dispatched).toBe(false)
    expect(result?.isError).toBe(true)
    expect(result?.content).toEqual([{ type: 'text', text: WRITE_LOCKED_MESSAGE }])
  })

  it('passes an allowed call through', async () => {
    const { listener } = capture()
    let dispatched = false
    const result = await listener?.(
      { name: 'write', arguments: { file_path: 'b.ts' }, agent: agentOf('main') },
      () => { dispatched = true; return Promise.resolve(passthrough) },
    )
    expect(dispatched).toBe(true)
    expect(result).toBe(passthrough)
  })

  it('passes a non-gated tool through untouched', async () => {
    const { listener } = capture()
    let dispatched = false
    await listener?.(
      { name: 'read', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => { dispatched = true; return Promise.resolve(passthrough) },
    )
    expect(dispatched).toBe(true)
  })

  it('passes a session without state through (subagents do not participate)', async () => {
    const { listener } = capture()
    let dispatched = false
    await listener?.(
      { name: 'write', arguments: { file_path: 'a.ts' }, agent: agentOf('child') },
      () => { dispatched = true; return Promise.resolve(passthrough) },
    )
    expect(dispatched).toBe(true)
  })

  it('passes a call with no agent through', async () => {
    const { listener } = capture()
    let dispatched = false
    await listener?.(
      { name: 'write', arguments: { file_path: 'a.ts' } },
      () => { dispatched = true; return Promise.resolve(passthrough) },
    )
    expect(dispatched).toBe(true)
  })
})

describe('write alignment after a successful call', () => {
  it('refreshes the tracked observation and clears the unread mark', async () => {
    const state = stateWithUnread(['a.ts'])
    state.tracked.set('a.ts', { fingerprint: 'old', size: 1, mtimeMs: 1 })
    const probe = new StubProbe()
    probe.observations.set('a.ts', { fingerprint: 'new', size: 5, mtimeMs: 7 })
    // Lock switched off so the write proceeds; alignment must still run and
    // clear the mark, which is what keeps a write from locking itself out.
    const { listener } = capture({ state, probe, enabled: () => false })
    const result = await listener?.(
      { name: 'write', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough),
    )
    expect(result).toBe(passthrough)
    expect(state.tracked.get('a.ts')).toEqual({ fingerprint: 'new', size: 5, mtimeMs: 7 })
    expect(state.unread.has('a.ts')).toBe(false)
  })

  it('does not add an untracked path when auto tracking is off', async () => {
    const state = stateWithUnread([])
    const probe = new StubProbe()
    probe.observations.set('b.ts', { fingerprint: 'fp-b', size: 2, mtimeMs: 2 })
    const { listener } = capture({ state, probe, autoTrackWrite: () => false })
    await listener?.(
      { name: 'write', arguments: { file_path: 'b.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough),
    )
    expect(state.tracked.has('b.ts')).toBe(false)
    expect(state.unread.has('b.ts')).toBe(false)
  })

  it('still refreshes a tracked path when auto tracking is off', async () => {
    const state = stateWithUnread([])
    state.tracked.set('a.ts', { fingerprint: 'old', size: 1, mtimeMs: 1 })
    const probe = new StubProbe()
    probe.observations.set('a.ts', { fingerprint: 'new', size: 6, mtimeMs: 6 })
    const { listener } = capture({ state, probe, autoTrackWrite: () => false })
    await listener?.(
      { name: 'write', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough),
    )
    expect(state.tracked.get('a.ts')?.fingerprint).toBe('new')
  })

  it('leaves state untouched when the call failed', async () => {
    const state = stateWithUnread([])
    state.tracked.set('a.ts', { fingerprint: 'old', size: 1, mtimeMs: 1 })
    const probe = new StubProbe()
    probe.observations.set('a.ts', { fingerprint: 'new', size: 6, mtimeMs: 6 })
    const failure: ToolExecutionResult = { isError: true, error: { message: 'boom' }, content: [] }
    const { listener } = capture({ state, probe })
    const result = await listener?.(
      { name: 'write', arguments: { file_path: 'a.ts' }, agent: agentOf('main') },
      () => Promise.resolve(failure),
    )
    expect(result).toBe(failure)
    expect(state.tracked.get('a.ts')?.fingerprint).toBe('old')
  })

  it('does not add a path whose observation is missing', async () => {
    const state = stateWithUnread([])
    const probe = new StubProbe()
    const { listener } = capture({ state, probe })
    await listener?.(
      { name: 'write', arguments: { file_path: 'ghost.ts' }, agent: agentOf('main') },
      () => Promise.resolve(passthrough),
    )
    expect(state.tracked.size).toBe(0)
  })
})