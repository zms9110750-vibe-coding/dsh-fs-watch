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
import type { SessionState, SessionStates } from '../src/host/sessions'
import { MatchBaseline, UnreadSet } from '../src/host/state'
import { WRITE_LOCKED_MESSAGE } from '../src/shared/messages'

const ROOT = resolve('lock-fixture-root')

/** A session state whose unread set holds the given relative paths. */
function stateWithUnread(paths: readonly string[]): SessionState {
  const unread = new UnreadSet()
  for (const path of paths) unread.add(path)
  return { tracked: new Map(), unread, baseline: new MatchBaseline(), root: ROOT }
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
function capture(): { listener?: (exec: FakeExec, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult> } {
  const ref: { listener?: (exec: FakeExec, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult> } = {}
  const ctx = {
    on: (event: string, listener: unknown) => {
      if (event === 'tools/execute') {
        ref.listener = listener as (exec: FakeExec, next: () => Promise<ToolExecutionResult>) => Promise<ToolExecutionResult>
      }
      return () => {}
    },
  } as unknown as Context
  const sessions = { get: (id: string) => (id === 'main' ? stateWithUnread(['a.ts']) : undefined) } as unknown as SessionStates
  registerWriteLock(ctx, { sessions, enabled: () => true, log: { debug: () => {} } })
  return ref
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
    const { listener } = capture()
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
