import { describe, expect, it } from 'vitest'
import { readContextText } from '../src/host/context-text'
import type { ContextState } from '../src/host/context-text'
import { renderInjection } from '../src/shared/injection'
import type { PendingEvent } from '../src/host/state'
import type { FileFact } from '../src/shared/summary'

const ROOT = '/workspace'
const NOW = new Date(2026, 0, 2, 3, 4, 5).getTime()

/** One side of a change. */
function fact(size: number): FileFact {
  return { size, mtimeMs: NOW }
}

/** One session state with the given findings. */
function stateOf(events: readonly PendingEvent[] = [], options: { notice?: string | null } = {}): ContextState {
  return {
    root: ROOT,
    pending: { events: [...events] },
    notice: options.notice ?? null,
  }
}

/** An added event. */
function added(path: string): PendingEvent {
  return { kind: 'added', path, origin: 'scan', before: null, after: fact(1) }
}

describe('readContextText', () => {
  it('returns nothing when the round found nothing', () => {
    expect(readContextText(stateOf())).toBe('')
  })

  it('renders the change list exactly like the renderer', () => {
    const events: PendingEvent[] = [
      added('a.ts'),
      { kind: 'changed', path: 'b.ts', origin: 'scan', before: fact(1), after: fact(2) },
    ]
    expect(readContextText(stateOf(events), NOW)).toBe(renderInjection(events, {
      workspaceRoot: ROOT,
      now: NOW,
    }))
  })

  it('is stable across calls so the request assembly sees the same text twice', () => {
    const state = stateOf([added('a.ts')])
    const first = readContextText(state, NOW)
    expect(first).not.toBe('')
    // The loop re-applies every accepted context provider before appending the
    // snapshot; a second read must return the same text or the notice is lost.
    expect(readContextText(state, NOW)).toBe(first)
    expect(state.pending.events).toHaveLength(1)
  })

  it('lets a notice outrank the change list', () => {
    const state = stateOf([added('a.ts')], { notice: '已超限' })
    expect(readContextText(state, NOW)).toBe('已超限')
    // Reading is not a delivery: the notice stays until the next round replaces it.
    expect(state.notice).toBe('已超限')
  })

  it('returns the notice while the list is empty too', () => {
    const state = stateOf([], { notice: '已超限' })
    expect(readContextText(state, NOW)).toBe('已超限')
  })
})
