import { describe, expect, it } from 'vitest'
import { readContextText } from '../src/host/context-text'
import type { ContextState } from '../src/host/context-text'
import { renderInjection } from '../src/shared/injection'
import type { PendingEvent } from '../src/host/state'

const ROOT = '/workspace'

/** One session state with the given findings. */
function stateOf(events: readonly PendingEvent[] = [], options: {
  notice?: string | null
  mtimes?: Map<string, number | undefined>
} = {}): ContextState {
  return {
    root: ROOT,
    pending: { events: [...events], mtimes: options.mtimes ?? new Map() },
    notice: options.notice ?? null,
  }
}

describe('readContextText', () => {
  it('returns nothing when the round found nothing', () => {
    expect(readContextText(stateOf())).toBe('')
  })

  it('renders the change list exactly like the renderer', () => {
    const events: PendingEvent[] = [
      { kind: 'added', path: 'a.ts', origin: 'scan' },
      { kind: 'changed', path: 'b.ts', origin: 'scan' },
    ]
    const state = stateOf(events, { mtimes: new Map([['b.ts', 1000]]) })
    expect(readContextText(state)).toBe(renderInjection(events, {
      workspaceRoot: ROOT,
      mtimes: new Map([['b.ts', 1000]]),
    }))
  })

  it('is stable across calls so the request assembly sees the same text twice', () => {
    const state = stateOf([{ kind: 'added', path: 'a.ts', origin: 'scan' }])
    const first = readContextText(state)
    expect(first).not.toBe('')
    // The loop re-applies every accepted context provider before appending the
    // snapshot; a second read must return the same text or the notice is lost.
    expect(readContextText(state)).toBe(first)
    expect(state.pending.events).toHaveLength(1)
  })

  it('lets a notice outrank the change list', () => {
    const state = stateOf([{ kind: 'added', path: 'a.ts', origin: 'scan' }], { notice: '已超限' })
    expect(readContextText(state)).toBe('已超限')
    // Reading is not a delivery: the notice stays until the next round replaces it.
    expect(state.notice).toBe('已超限')
  })

  it('returns the notice while the list is empty too', () => {
    const state = stateOf([], { notice: '已超限' })
    expect(readContextText(state)).toBe('已超限')
  })
})
