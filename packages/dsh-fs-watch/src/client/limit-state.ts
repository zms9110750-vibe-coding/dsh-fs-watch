/**
 * The tracking-limit field as a pure reducer.
 *
 * Two facts about this field force the shape. First, a write is asynchronous: a
 * snapshot arriving while the user's edit is still in flight must not drag the
 * control back to the old value — that is the visible "bounce" the user saw.
 * Second, the slider's position is a lossy view of the value (4095 and 4096 land
 * on the same position), so a slider edit may never be turned back into a number
 * by reading the position; only the value the user produced is written.
 *
 * The reducer therefore keeps `value` (authoritative, what is shown and what will
 * be written) apart from `committed` (the last accepted value), records which
 * control the current edit came from, and ignores remote snapshots entirely while
 * a commit is pending.
 * @module dsh-fs-watch/client/limit-state
 */

import { TRACK_LIMIT_MAX, TRACK_LIMIT_MIN, clampPosition, limitFromPosition, positionFromLimit } from './config-fields'

/** Which control produced the current edit. */
export type LimitSource = 'slider' | 'number'

/** One field state. */
export interface LimitState {
  /** Authoritative value: what the control shows and what a commit would write. */
  readonly value: number
  /** Last value the Host accepted. */
  readonly committed: number
  /** Which control is mid-edit, or `null` when idle. */
  readonly source: LimitSource | null
  /** Slider position; authoritative only while {@link source} is `'slider'`. */
  readonly position: number
  /** Whether a write is in flight. */
  readonly pending: boolean
  /** Failure text from the last rejected write. */
  readonly error: string | null
}

/** One commit a transition asks the caller to perform. */
export interface LimitCommit {
  /** Value to write. */
  readonly next: number
  /** Value to restore if the write is refused. */
  readonly prev: number
  /** Control the edit came from; decides which side shows the failure. */
  readonly from: LimitSource
}

/** Everything that can happen to the field. */
export type LimitEvent =
  | { readonly type: 'sliderInput'; readonly position: number }
  | { readonly type: 'sliderCommit' }
  | { readonly type: 'numberInput'; readonly raw: string }
  | { readonly type: 'numberCommit' }
  | { readonly type: 'commitSuccess' }
  | { readonly type: 'commitRejected'; readonly error: string }
  | { readonly type: 'remoteSnapshot'; readonly value: number }

/** What one event produced: the next state, plus a commit when one is due. */
export interface LimitTransition {
  /** State after the event. */
  readonly state: LimitState
  /** Write the caller must perform, if any. */
  readonly commit?: LimitCommit
}

/** Coerce one value into the accepted range. */
export function clampLimitValue(value: number): number {
  if (!Number.isFinite(value)) return TRACK_LIMIT_MIN
  return Math.min(TRACK_LIMIT_MAX, Math.max(TRACK_LIMIT_MIN, Math.round(value)))
}

/**
 * Build the field's first state from a Host value.
 * @param value - the accepted value.
 * @returns an idle state.
 */
export function initialLimitState(value: number): LimitState {
  const committed = clampLimitValue(value)
  return {
    value: committed,
    committed,
    source: null,
    position: positionFromLimit(committed),
    pending: false,
    error: null,
  }
}

/**
 * Apply one event.
 *
 * A commit is only raised from a commit event that follows an edit from the same
 * control; every other event only moves state.
 * @param state - current state.
 * @param event - the event to apply.
 * @returns the next state and, when due, the commit to perform.
 */
export function limitReducer(state: LimitState, event: LimitEvent): LimitTransition {
  switch (event.type) {
    case 'sliderInput': {
      const position = clampPosition(event.position)
      // Slider edits come from the position; they never round-trip through it.
      return { state: { ...state, position, value: limitFromPosition(position), source: 'slider' } }
    }
    case 'numberInput': {
      const parsed = Number.parseInt(event.raw.trim(), 10)
      const value = Number.isFinite(parsed) ? clampLimitValue(parsed) : state.value
      // A number edit derives its position; the position is never read back.
      return { state: { ...state, value, source: 'number', position: positionFromLimit(value) } }
    }
    case 'sliderCommit':
      return commit(state, 'slider')
    case 'numberCommit':
      return commit(state, 'number')
    case 'commitSuccess': {
      return {
        state: {
          ...state,
          committed: state.value,
          source: null,
          position: positionFromLimit(state.value),
          pending: false,
          error: null,
        },
      }
    }
    case 'commitRejected': {
      return {
        state: {
          ...state,
          value: state.committed,
          source: null,
          position: positionFromLimit(state.committed),
          pending: false,
          error: event.error,
        },
      }
    }
    case 'remoteSnapshot': {
      // The load-bearing line: while our own write is in flight the Host still
      // reports the OLD value, and adopting it is exactly the bounce we removed.
      if (state.pending) return { state }
      const committed = clampLimitValue(event.value)
      if (state.source !== null) return { state: { ...state, committed } }
      return {
        state: { ...state, committed, value: committed, position: positionFromLimit(committed) },
      }
    }
  }
}

/** Raise a commit for one control, or settle a no-op edit. */
function commit(state: LimitState, from: LimitSource): LimitTransition {
  if (state.source === null) return { state }
  if (state.value === state.committed) {
    // Nothing changed: end the edit without a write.
    return { state: { ...state, source: null, pending: false, error: null } }
  }
  return {
    state: { ...state, pending: true, error: null },
    commit: { next: state.value, prev: state.committed, from },
  }
}
