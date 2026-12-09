import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { SessionStates } from '../src/host/sessions'

/** Minimal Agent shape the depth helper and the registry actually read. */
function agentOf(id: string, cwd: string | undefined, depth = 0): Agent {
  return {
    id,
    session: { id, header: { cwd, delegationDepth: depth } },
    options: {},
  } as unknown as Agent
}

/** Minimal Session shape the registry reads. */
function sessionOf(id: string, cwd: string | undefined, depth?: number): Session {
  return { id, header: { cwd, ...depth === undefined ? {} : { delegationDepth: depth } } } as unknown as Session
}

const silent = { debug: () => {} }

describe('SessionStates.ensure', () => {
  it('creates state for a main session and reuses it', () => {
    const states = new SessionStates(silent)
    const first = states.ensure(agentOf('s1', '/workspace'))
    expect(first).toBeDefined()
    expect(first?.root).toBe('/workspace')
    expect(states.ensure(agentOf('s1', '/workspace'))).toBe(first)
    expect(states.size).toBe(1)
  })

  it('skips a subagent session', () => {
    const logs: string[] = []
    const states = new SessionStates({ debug: message => { logs.push(message) } })
    expect(states.ensure(agentOf('child', '/workspace', 1))).toBeUndefined()
    expect(states.size).toBe(0)
    expect(logs.some(line => line.includes('subagent'))).toBe(true)
  })

  it('treats a missing depth as top-level', () => {
    const states = new SessionStates(silent)
    const agent = { id: 's2', session: { id: 's2', header: { cwd: '/w' } }, options: {} } as unknown as Agent
    expect(states.ensure(agent)).toBeDefined()
  })

  it('skips a session without a workspace root and logs why', () => {
    const logs: string[] = []
    const states = new SessionStates({ debug: message => { logs.push(message) } })
    expect(states.ensure(agentOf('s3', undefined))).toBeUndefined()
    expect(states.size).toBe(0)
    expect(logs.some(line => line.includes('workspace root'))).toBe(true)
  })
})

describe('SessionStates.ensureForSession', () => {
  it('reads depth from the session header', () => {
    const states = new SessionStates(silent)
    expect(states.ensureForSession(sessionOf('child', '/w', 2))).toBeUndefined()
    expect(states.ensureForSession(sessionOf('main', '/w', 0))?.root).toBe('/w')
  })

  it('treats an absent header depth as top-level', () => {
    const states = new SessionStates(silent)
    expect(states.ensureForSession(sessionOf('main', '/w'))?.root).toBe('/w')
  })
})

describe('SessionStates lifecycle', () => {
  it('deletes one session and reports whether it existed', () => {
    const states = new SessionStates(silent)
    states.ensure(agentOf('s1', '/w'))
    expect(states.get('s1')).toBeDefined()
    expect(states.delete('s1')).toBe(true)
    expect(states.delete('s1')).toBe(false)
    expect(states.get('s1')).toBeUndefined()
  })

  it('clears every session on dispose', () => {
    const states = new SessionStates(silent)
    states.ensure(agentOf('s1', '/w'))
    states.ensure(agentOf('s2', '/w'))
    states.dispose()
    expect(states.size).toBe(0)
  })
})

describe('SessionStates restore', () => {
  it('adopts the stored state when the session is created', () => {
    const states = new SessionStates(silent, id => id === 's1'
      ? { tracked: new Map([['a.ts', { fingerprint: 'fp-a', size: 1, mtimeMs: 1 }]]), unread: new Set(['a.ts']) }
      : undefined)
    const state = states.ensure(agentOf('s1', '/w'))
    expect(state?.tracked.get('a.ts')).toEqual({ fingerprint: 'fp-a', size: 1, mtimeMs: 1 })
    expect(state?.unread.has('a.ts')).toBe(true)
  })

  it('consults the store once per session, not on every lookup', () => {
    let calls = 0
    const states = new SessionStates(silent, () => {
      calls += 1
      return { tracked: new Map(), unread: new Set() }
    })
    states.ensure(agentOf('s1', '/w'))
    states.ensure(agentOf('s1', '/w'))
    expect(calls).toBe(1)
  })

  it('skips restoring a subagent or a session without a workspace', () => {
    let calls = 0
    const states = new SessionStates(silent, () => {
      calls += 1
      return { tracked: new Map(), unread: new Set() }
    })
    states.ensure(agentOf('child', '/w', 1))
    states.ensure(agentOf('s3', undefined))
    expect(calls).toBe(0)
  })
})