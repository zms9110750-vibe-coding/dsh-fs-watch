/**
 * The per-turn scan trigger.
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
 * Consequence of the choice: the scan runs *before* the turn actually closes, and
 * the listener is awaited, so filesystem work here is on the turn's critical path.
 * A listener that objects by steering re-opens the turn, and this hook then fires
 * again at the next closing attempt — "once per turn" means once per closing
 * attempt, which is the correct reading for a scan that must not be skipped.
 *
 * This batch only scans. Reporting the events and running the mute flow are the
 * next batch's work, and the TODO below marks where they attach.
 * @module dsh-fs-watch/host/turn-scan
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ScanDriver } from './scan-driver'
import type { SessionStates } from './sessions'

/** Where the hook reports scan problems and skipped work. */
export interface TurnScanLog {
  /**
   * Record one non-fatal scan problem.
   * @param message - what failed.
   */
  debug(message: string): void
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
  /** Normalized tracking cap, read fresh on every round. */
  readonly cap: () => number
  /** Whether scanning is the active rule mode right now. */
  readonly enabled: () => boolean
  /** Log sink. */
  readonly log: TurnScanLog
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
    const state = options.sessions.ensure(agent)
    if (state === undefined) return
    try {
      const rules = await options.readRules(String(agent.id))
      const outcome = await options.driver.runOnce(state, rules, options.cap())
      if (outcome.overflow) {
        // TODO(next batch): append the mute rule, clear both sets, inject the notice.
        options.log.debug(`fs-watch: session "${String(agent.id)}" overflowed at cap ${options.cap()}`)
      }
      if (outcome.events.length > 0) {
        // TODO(next batch): render via renderInjection and inject.
        options.log.debug(`fs-watch: session "${String(agent.id)}" scanned ${outcome.events.length} change(s)`)
      }
    } catch (error: unknown) {
      // A scan failure must never become a turn failure.
      options.log.debug(`fs-watch: scan failed for "${String(agent.id)}": ${String(error)}`)
    }
  })
  return () => { off() }
}
