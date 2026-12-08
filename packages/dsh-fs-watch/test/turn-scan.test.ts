import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { FileProbe, ObservedFile } from '../src/host/probe'
import { ScanDriver } from '../src/host/scan-driver'
import { SessionStates } from '../src/host/sessions'
import { registerTurnScan } from '../src/host/turn-scan'
import type { TurnScanOptions } from '../src/host/turn-scan'
import { renderInjection } from '../src/shared/injection'
import { renderOverLimitMessage } from '../src/shared/messages'
import type { PendingEvent } from '../src/host/state'

const ROOT = '/workspace'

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

/** Observation helper. */
function observed(fingerprint: string, mtime: number): ObservedFile {
  return { fingerprint, size: 1, mtime }
}

/** A fake agent that records injections. */
function agentOf(injected: unknown[], behaviour?: (message: unknown) => void): Agent {
  return {
    id: 's1',
    session: { id: 's1', header: { cwd: ROOT, delegationDepth: 0 } },
    options: {},
    inject: (message: unknown) => {
      injected.push(message)
      behaviour?.(message)
    },
  } as unknown as Agent
}

/** Capture the listener a registration installs. */
function capture(ctxRef: { listener?: (payload: { agent: Agent }) => Promise<void> }): Context {
  return {
    on: (event: string, listener: (payload: { agent: Agent }) => Promise<void>) => {
      if (event === 'agent/turn-stopping') ctxRef.listener = listener
      return () => {}
    },
  } as unknown as Context
}

/** Run one turn with the given options. */
async function runTurn(options: TurnScanOptions, agent: Agent): Promise<void> {
  const ref: { listener?: (payload: { agent: Agent }) => Promise<void> } = {}
  registerTurnScan(capture(ref), options)
  expect(ref.listener).toBeDefined()
  await ref.listener?.({ agent })
}

/** Base options around a real driver and state registry. */
function optionsOf(overrides: Partial<TurnScanOptions> & Pick<TurnScanOptions, 'sessions' | 'driver'>): TurnScanOptions {
  return {
    readRules: async () => '**',
    writeRules: async () => {},
    cap: () => 1024,
    notifyChanges: () => true,
    enabled: () => true,
    log: { debug: () => {} },
    ...overrides,
  }
}

describe('turn scan: injection', () => {
  it('says nothing when the round found nothing', async () => {
    const injected: unknown[] = []
    const sessions = new SessionStates()
    const agent = agentOf(injected)
    const options = optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map())),
    })
    await runTurn(options, agent)
    expect(injected).toEqual([])
  })

  it('injects the rendered change list with the fs-watch source', async () => {
    const injected: Array<{ content: Array<{ text: string }>; source: { kind: string } }> = []
    const sessions = new SessionStates()
    const agent = agentOf(injected)

    // First turn establishes the baseline silently.
    const probe = new FakeProbe(new Map([['a.ts', observed('fp-a', 1000)]]))
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(probe) }), agent)
    expect(injected).toEqual([])

    // Second turn sees a new file and a changed one.
    const next = new FakeProbe(new Map([
      ['a.ts', observed('fp-a2', 2000)],
      ['b.ts', observed('fp-b', 3000)],
    ]))
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(next) }), agent)

    const events: PendingEvent[] = [
      { kind: 'changed', path: 'a.ts', origin: 'scan' },
      { kind: 'added', path: 'b.ts', origin: 'scan' },
    ]
    const expected = renderInjection(events, {
      workspaceRoot: ROOT,
      mtimes: new Map<string, number | undefined>([['a.ts', 2000], ['b.ts', 3000]]),
    })
    expect(injected).toHaveLength(1)
    expect(injected[0]?.content.map(block => block.text).join('')).toBe(expected)
    expect(injected[0]?.source.kind).toBe('fs-watch')
  })

  it('updates state but stays silent when notifications are off', async () => {
    const injected: unknown[] = []
    const sessions = new SessionStates()
    const agent = agentOf(injected)
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 1)]]))) }), agent)
    await runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a2', 2)]]))),
      notifyChanges: () => false,
    }), agent)
    expect(injected).toEqual([])
    expect(sessions.get('s1')?.tracked.get('a.ts')?.fingerprint).toBe('fp-a2')
  })

  it('does nothing when scanning is disabled', async () => {
    const injected: unknown[] = []
    const sessions = new SessionStates()
    await runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 1)]]))),
      enabled: () => false,
    }), agentOf(injected))
    expect(injected).toEqual([])
    expect(sessions.get('s1')).toBeUndefined()
  })

  it('swallows an injection failure', async () => {
    const sessions = new SessionStates()
    const agent = agentOf([], () => { throw new Error('agent disposed') })
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 1)]]))) }), agent)
    await expect(runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a2', 2)]]))),
    }), agent)).resolves.toBeUndefined()
  })
})

describe('turn scan: mute flow', () => {
  it('writes the mute rule before clearing both sets, then injects', async () => {
    const injected: Array<{ content: Array<{ text: string }>; source: { kind: string } }> = []
    const sessions = new SessionStates()
    const agent = agentOf(injected)
    const observed0: { rules: string } = { rules: '**' }
    const seen: Array<{ atWrite: number }> = []
    let stateAtWrite: { tracked: number; unread: number } | undefined

    const options = optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([
        ['a.ts', observed('fp-a', 1)],
        ['b.ts', observed('fp-b', 2)],
        ['c.ts', observed('fp-c', 3)],
      ]))),
      cap: () => 2,
      readRules: async () => observed0.rules,
      writeRules: async (_id, rules) => {
        const state = sessions.get('s1')
        stateAtWrite = { tracked: state?.tracked.size ?? -1, unread: state?.unread.size ?? -1 }
        seen.push({ atWrite: stateAtWrite.tracked })
        observed0.rules = rules
      },
    })
    await runTurn(options, agent)

    expect(seen).toHaveLength(1)
    expect(stateAtWrite?.tracked).toBe(2)
    expect(observed0.rules).toBe('**\n!**')
    const state = sessions.get('s1')
    expect(state?.tracked.size).toBe(0)
    expect(state?.unread.size).toBe(0)
    expect(injected).toHaveLength(1)
    expect(injected[0]?.content.map(block => block.text).join('')).toBe(renderOverLimitMessage(2))
    expect(injected[0]?.source.kind).toBe('fs-watch')
  })

  it('abandons the mute when the rule write fails', async () => {
    const injected: unknown[] = []
    const sessions = new SessionStates()
    const agent = agentOf(injected)
    await expect(runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([
        ['a.ts', observed('fp-a', 1)],
        ['b.ts', observed('fp-b', 2)],
        ['c.ts', observed('fp-c', 3)],
      ]))),
      cap: () => 2,
      writeRules: async () => { throw new Error('read-only rule file') },
    }), agent)).resolves.toBeUndefined()

    const state = sessions.get('s1')
    expect(state?.tracked.size).toBe(2)
    expect(injected).toEqual([])
  })
})
