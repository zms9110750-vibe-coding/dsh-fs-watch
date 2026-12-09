/**
 * The per-turn scan trigger, plus what happens with what it found.
 *
 * Why `agent/turn-stopping` rather than `agent/pre-step`: the two fire at
 * different granularities. `agent/pre-step` is a per-STEP waterfall that runs
 * after the loop has already claimed the inbox batch and assembled the prompt, so
 * it fires once per model step — several times inside one turn — and anything it
 * observes moves the very request it is preparing. `agent/turn-stopping` is a
 * serial listener that runs exactly once per turn, when the model owes no further
 * response and before the turn boundary commits; a turn that closes is a turn
 * whose request cycle is over, which is precisely the moment "what changed since
 * the model last looked" becomes meaningful. (`dsh-agent/src/runtime-types.ts:339-351`
 * for pre-step, `:401-418` for turn-stopping.)
 *
 * Older report: `pre-step` also runs after the inbox claim
 * (`dsh-agent-loop/src/agent.ts:293`) and after `systemPrompt.assemble()`
 * (`:300`), so a notice produced there would wait for the next step.
 *
 * The listener is awaited and sits on the turn-closing path; a turn kept open by
 * steering fires it again at the next closing attempt.
 *
 * This listener never talks to the model. It only records what the round found in
 * `state.pending` (or `state.notice`), and the runtime-context contribution reads
 * and clears that before the next request — see `host/runtime-context.ts`. That
 * ordering is what makes the change list appear while the model is answering
 * rather than after it.
 *
 * Two outcomes, in the design's fixed order:
 * - overflow → append the mute rule to the rule file, then clear both sets, then
 *   record the explanation as the notice. Writing the rules first is what stops
 *   the next round from overflowing again; a failed write abandons the mute
 *   entirely so the state stays consistent with the rules on disk.
 * - ordinary changes → record them, unless notifications are off, in which case
 *   the state updates still happened and nothing is reported.
 * @module dsh-fs-watch/host/turn-scan
 */

import type { Context } from '@deepseek-ai/cordis'
import { renderOverLimitMessage } from '../shared/messages'
import { withMuteRule } from '../shared/mute'
import type { ScanDriver } from './scan-driver'
import type { SessionState, SessionStates } from './sessions'

/** Where the hook reports scan problems and skipped work. */
export interface TurnScanLog {
  /**
   * Record one non-fatal scan problem.
   * @param message - what failed.
   */
  debug(message: string): void
}

/** Optional state persistence the hook writes after each round. */
export interface TurnScanPersistence {
  /**
   * Write one session's state; failures are absorbed by the implementation.
   * @param sessionId - session id.
   * @param state - the session's state.
   */
  save(sessionId: string, state: SessionState): void
  /**
   * Take the one sentence explaining why persistence switched off.
   * @returns the sentence once, then `undefined`.
   */
  takeFailure(): string | undefined
}

/** Everything the hook needs from the plugin. */
export interface TurnScanOptions {
  /** Session state registry. */
  readonly sessions: SessionStates
  /** Round driver. */
  readonly driver: ScanDriver
  /**
   * Read the session's current rule text.
   * @param sessionId - owning session id.
   */
  readonly readRules: (sessionId: string) => Promise<string>
  /**
   * Replace the session's rule text.
   * @param sessionId - owning session id.
   * @param rules - complete new rule text.
   */
  readonly writeRules: (sessionId: string, rules: string) => Promise<void>
  /** Normalized tracking cap, read fresh on every round. */
  readonly cap: () => number
  /** Whether change notifications are on. */
  readonly notifyChanges: () => boolean
  /** Whether scanning is the active rule mode right now. */
  readonly enabled: () => boolean
  /** Log sink. */
  readonly log: TurnScanLog
  /** Optional state persistence, written after every round. */
  readonly persistence?: TurnScanPersistence
}

/**
 * Record one notice for the next request to report.
 * @param state - the session state that will carry it.
 * @param text - the complete notice.
 */
function queueNotice(state: SessionState, text: string): void {
  state.notice = text
  // The notice outranks the round's change list, so the list is dropped.
  state.pending = { events: [], mtimes: new Map() }
}

/**
 * Run the mute flow: rules first, then state, then the notice.
 * @param sessionId - the overflowing session's id.
 * @param cap - the cap that was crossed.
 * @param state - the session state to clear.
 * @param options - rule access and logging.
 */
async function mute(
  sessionId: string,
  cap: number,
  state: SessionState,
  options: TurnScanOptions,
): Promise<void> {
  const current = await options.readRules(sessionId)
  try {
    await options.writeRules(sessionId, withMuteRule(current))
  } catch (error: unknown) {
    // Without the mute rule on disk, clearing the sets would just refill them on
    // the next round, so the whole flow is abandoned.
    options.log.debug(`fs-watch: cannot write the mute rule for "${sessionId}": ${String(error)}`)
    return
  }
  state.tracked.clear()
  state.unread.clear()
  queueNotice(state, renderOverLimitMessage(cap))
}

/**
 * Register the per-turn scan.
 * @param ctx - plugin context; the listener is its effect.
 * @param options - state, driver, and live configuration readers.
 * @returns the disposer that removes the listener.
 */
export function registerTurnScan(ctx: Context, options: TurnScanOptions): () => void {
  const off = ctx.on('agent/turn-stopping', async ({ agent }) => {
    if (!options.enabled()) return
    const sessionId = String(agent.id)
    const state = options.sessions.ensure(agent)
    if (state === undefined) return
    // A restore failure surfaces here, before the round has anything to report.
    reportPersistenceFailure(state, options, sessionId)
    try {
      const rules = await options.readRules(sessionId)
      const cap = options.cap()
      const outcome = await options.driver.runOnce(state, rules, cap)

      if (outcome.overflow) {
        await mute(sessionId, cap, state, options)
      } else if (outcome.events.length > 0 && options.notifyChanges()) {
        // `removed` paths are already out of `tracked`, so they carry no time.
        const mtimes = new Map<string, number | undefined>()
        for (const event of outcome.events) mtimes.set(event.path, state.tracked.get(event.path)?.mtime)
        state.pending = { events: [...outcome.events], mtimes }
        state.notice = null
      } else {
        // Nothing to report this round: the previous findings stop applying, the
        // same way the harness clears its own runtime context.
        state.pending = { events: [], mtimes: new Map() }
      }

      // One write per round, after every state change this round made.
      options.persistence?.save(sessionId, state)
      reportPersistenceFailure(state, options, sessionId)
    } catch (error: unknown) {
      // A scan, injection, or persistence failure must never become a turn failure.
      options.log.debug(`fs-watch: scan failed for "${sessionId}": ${String(error)}`)
    }
  })
  return () => { off() }
}

/**
 * Report once, through the next request, that persistence switched itself off.
 * @param state - the session state that will carry the notice.
 * @param options - hook options carrying the persistence face.
 * @param sessionId - session id, for the log line.
 */
function reportPersistenceFailure(state: SessionState, options: TurnScanOptions, sessionId: string): void {
  const failure = options.persistence?.takeFailure()
  if (failure === undefined) return
  try {
    queueNotice(state, failure)
  } catch (error: unknown) {
    options.log.debug(`fs-watch: cannot queue the persistence failure for "${sessionId}": ${String(error)}`)
  }
}
