/**
 * Turn one session's pending findings into the text a model request carries.
 *
 * The scan runs when a turn closes, but the model must read the changes *before*
 * it answers, not after. So the scan only stores what it found and this reader —
 * called from the system prompt's runtime-context provider, i.e. before each
 * request — turns it into text and clears it.
 *
 * Reading is non-destructive on purpose. The loop re-applies every accepted
 * context provider at request admission (`refreshContext`, agent.ts:452) and
 * replaces the pre-step snapshot with the refreshed one before appending it
 * (`agent.ts:470-483`), so a provider that consumed its text on the first render
 * would hand the model an empty snapshot and the notice would never arrive.
 * Keeping the text stable also lets the loop's own section comparison deduplicate
 * it: the same list produces no new message on later requests.
 * @module dsh-fs-watch/host/context-text
 */

import { renderInjection } from '../shared/injection'
import type { SessionState } from './sessions'

/** The parts of a session state this reader uses. */
export type ContextState = Pick<SessionState, 'root' | 'pending' | 'notice'>

/**
 * Read the text to report. Does not clear: the next scan replaces it.
 *
 * A notice (over-limit, persistence switched off) outranks the change list: one
 * block carries one of them, never both.
 * @param state - the session state to read.
 * @returns the text, or `''` when there is nothing to report.
 */
export function readContextText(state: ContextState, now: number = Date.now()): string {
  return state.notice
    ?? renderInjection(state.pending.events, { workspaceRoot: state.root, now })
    ?? ''
}
