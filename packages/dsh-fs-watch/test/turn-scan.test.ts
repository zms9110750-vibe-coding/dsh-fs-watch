import { describe, expect, it } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import { takeContextText } from '../src/host/context-text'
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

/** A fake agent with a session id. */
function agentOf(): Agent {
  return {
    id: 's1',
    session: { id: 's1', header: { cwd: ROOT, delegationDepth: 0 } },
    options: {},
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
async function runTurn(options: TurnScanOptions, agent: Agent = agentOf()): Promise<void> {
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

describe('turn scan: it records findings instead of injecting them', () => {
  it('leaves an empty round with nothing pending', async () => {
    const sessions = new SessionStates()
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(new FakeProbe(new Map())) }))
    expect(sessions.get('s1')?.pending.events).toEqual([])
    expect(sessions.get('s1')?.notice).toBeNull()
  })

  it('stores the round events and mtimes for the next request', async () => {
    const sessions = new SessionStates()
    const agent = agentOf()

    // First turn establishes the baseline silently.
    const probe = new FakeProbe(new Map([['a.ts', observed('fp-a', 1000)]]))
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(probe) }), agent)
    expect(sessions.get('s1')?.pending.events).toEqual([])

    // Second turn sees a new file and a changed one.
    const next = new FakeProbe(new Map([
      ['a.ts', observed('fp-a2', 2000)],
      ['b.ts', observed('fp-b', 3000)],
    ]))
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(next) }), agent)

    const state = sessions.get('s1')
    const expected: PendingEvent[] = [
      { kind: 'changed', path: 'a.ts', origin: 'scan' },
      { kind: 'added', path: 'b.ts', origin: 'scan' },
    ]
    expect(state?.pending.events).toEqual(expected)
    expect(state?.pending.mtimes.get('a.ts')).toBe(2000)
    expect(state?.pending.mtimes.get('b.ts')).toBe(3000)

    // What the request would carry is exactly the renderer's output. Read it
    // before comparing: taking the text consumes it.
    const carried = state === undefined ? '' : takeContextText(state)
    expect(carried).toBe(renderInjection(expected, {
      workspaceRoot: ROOT,
      mtimes: new Map<string, number | undefined>([['a.ts', 2000], ['b.ts', 3000]]),
    }))
  })

  it('updates state but records nothing when notifications are off', async () => {
    const sessions = new SessionStates()
    await runTurn(optionsOf({ sessions, driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 1)]]))) }))
    await runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a2', 2)]]))),
      notifyChanges: () => false,
    }))
    expect(sessions.get('s1')?.pending.events).toEqual([])
    expect(sessions.get('s1')?.tracked.get('a.ts')?.fingerprint).toBe('fp-a2')
  })

  it('does nothing when scanning is disabled', async () => {
    const sessions = new SessionStates()
    await runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 1)]]))),
      enabled: () => false,
    }))
    expect(sessions.get('s1')).toBeUndefined()
  })

  it('records a persistence failure as the notice', async () => {
    const sessions = new SessionStates()
    await runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([['a.ts', observed('fp-a', 1)]]))),
      persistence: { save: () => {}, takeFailure: () => '持久化已关闭' },
    }))
    expect(sessions.get('s1')?.notice).toBe('持久化已关闭')
  })
})

describe('turn scan: mute flow', () => {
  it('writes the mute rule before clearing both sets, then records the notice', async () => {
    const sessions = new SessionStates()
    const rules: { text: string } = { text: '**' }
    const seen: Array<{ trackedAtWrite: number }> = []

    const options = optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([
        ['a.ts', observed('fp-a', 1)],
        ['b.ts', observed('fp-b', 2)],
        ['c.ts', observed('fp-c', 3)],
      ]))),
      cap: () => 2,
      readRules: async () => rules.text,
      writeRules: async (_id, text) => {
        const state = sessions.get('s1')
        seen.push({ trackedAtWrite: state?.tracked.size ?? -1 })
        rules.text = text
      },
    })
    await runTurn(options)

    expect(seen).toEqual([{ trackedAtWrite: 2 }])
    expect(rules.text).toBe('**\n!**')
    const state = sessions.get('s1')
    expect(state?.tracked.size).toBe(0)
    expect(state?.unread.size).toBe(0)
    expect(state?.notice).toBe(renderOverLimitMessage(2))
    // The notice outranks the change list: nothing of this round is reported.
    expect(state?.pending.events).toEqual([])
    expect(state === undefined ? '' : takeContextText(state)).toBe(renderOverLimitMessage(2))
  })

  it('abandons the mute when the rule write fails', async () => {
    const sessions = new SessionStates()
    await expect(runTurn(optionsOf({
      sessions,
      driver: new ScanDriver(new FakeProbe(new Map([
        ['a.ts', observed('fp-a', 1)],
        ['b.ts', observed('fp-b', 2)],
        ['c.ts', observed('fp-c', 3)],
      ]))),
      cap: () => 2,
      writeRules: async () => { throw new Error('read-only rule file') },
    }))).resolves.toBeUndefined()

    const state = sessions.get('s1')
    expect(state?.tracked.size).toBe(2)
    expect(state?.notice).toBeNull()
    expect(state?.pending.events).toEqual([])
  })
})
