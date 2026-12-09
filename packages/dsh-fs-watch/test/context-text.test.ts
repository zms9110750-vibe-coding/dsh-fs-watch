import { describe, expect, it } from 'vitest'
import { takeContextText } from '../src/host/context-text'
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

describe('takeContextText', () => {
  it('returns nothing when the round found nothing', () => {
    expect(takeContextText(stateOf())).toBe('')
  })

  it('renders the change list exactly like the renderer', () => {
    const events: PendingEvent[] = [
      { kind: 'added', path: 'a.ts', origin: 'scan' },
      { kind: 'changed', path: 'b.ts', origin: 'scan' },
    ]
    const state = stateOf(events, { mtimes: new Map([['b.ts', 1000]]) })
    expect(takeContextText(state)).toBe(renderInjection(events, {
      workspaceRoot: ROOT,
      mtimes: new Map([['b.ts', 1000]]),
    }))
  })

  it('reports once: the state is empty afterwards', () => {
    const state = stateOf([{ kind: 'added', path: 'a.ts', origin: 'scan' }])
    expect(takeContextText(state)).not.toBe('')
    expect(state.pending.events).toEqual([])
    expect(state.pending.mtimes.size).toBe(0)
    expect(takeContextText(state)).toBe('')
  })

  it('lets a notice outrank the change list', () => {
    const state = stateOf([{ kind: 'added', path: 'a.ts', origin: 'scan' }], { notice: '已超限' })
    expect(takeContextText(state)).toBe('已超限')
    expect(state.notice).toBeNull()
    expect(state.pending.events).toEqual([])
  })

  it('leaves the notice in place until something delivers it', () => {
    const state = stateOf([], { notice: '已超限' })
    // An empty pending set does not consume the notice: only a delivery does.
    expect(state.notice).toBe('已超限')
    expect(takeContextText(state)).toBe('已超限')
    expect(state.notice).toBeNull()
  })
})
