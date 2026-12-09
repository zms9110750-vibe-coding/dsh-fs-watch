/**
 * Turn one session's pending findings into the text a model request carries.
 *
 * The scan runs when a turn closes, but the model must read the changes *before*
 * it answers, not after. So the scan only stores what it found and this reader —
 * called from the system prompt's runtime-context provider, i.e. before each
 * request — turns it into text and clears it.
 *
 * Clearing on delivery is deliberate: a notice is reported once. The cost is that
 * a failed request retry does not carry it again; the loop re-reads contexts per
 * attempt, and the text is already spent.
 * @module dsh-fs-watch/host/context-text
 */

import { renderInjection } from '../shared/injection'
import type { SessionState } from './sessions'

/** The parts of a session state this reader uses. */
export type ContextState = Pick<SessionState, 'root' | 'pending' | 'notice'>

/**
 * Take the text to report, clearing what it consumed.
 *
 * A notice (over-limit, persistence switched off) outranks the change list: one
 * block carries one of them, never both.
 * @param state - the session state to read and clear.
 * @returns the text, or `''` when there is nothing to report.
 */
export function takeContextText(state: ContextState): string {
  const text = state.notice
    ?? renderInjection(state.pending.events, { workspaceRoot: state.root, mtimes: state.pending.mtimes })
    ?? ''
  if (text.length === 0) return ''
  state.notice = null
  state.pending = { events: [], mtimes: new Map() }
  return text
}
