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
 * Two outcomes, in the design's fixed order:
 * - overflow → append the mute rule to the rule file, then clear both sets, then
 *   inject the explanation. Writing the rules first is what stops the next round
 *   from overflowing again; a failed write abandons the mute entirely so the
 *   state stays consistent with the rules on disk.
 * - ordinary changes → render and inject, unless notifications are off, in which
 *   case the state updates still happened and nothing is said.
 * @module dsh-fs-watch/host/turn-scan
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { renderInjection } from '../shared/injection'
import { renderOverLimitMessage } from '../shared/messages'
import { withMuteRule } from '../shared/mute'
import { fsWatchMessage } from './message-source'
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
 * Deliver one notice to the agent.
 *
 * The injection is the harness's own inbox path, so it lands in the transcript
 * like any other injected context and never wakes the driver.
 * @param agent - the agent whose turn just closed.
 * @param text - the complete notice.
 */
function injectNotice(agent: Agent, text: string): void {
  agent.inject(fsWatchMessage(text))
}

/**
 * Run the mute flow: rules first, then state, then the notice.
 * @param agent - the agent that overflowed.
 * @param sessionId - its session id.
 * @param cap - the cap that was crossed.
 * @param state - the session state to clear.
 * @param options - rule access and logging.
 */
async function mute(
  agent: Agent,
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
  try {
    injectNotice(agent, renderOverLimitMessage(cap))
  } catch (error: unknown) {
    options.log.debug(`fs-watch: cannot inject the over-limit notice for "${sessionId}": ${String(error)}`)
  }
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
    // A restore failure surfaces here, before the round has anything to report.
    reportPersistenceFailure(agent, options, sessionId)
    if (state === undefined) return
    try {
      const rules = await options.readRules(sessionId)
      const cap = options.cap()
      const outcome = await options.driver.runOnce(state, rules, cap)

      if (outcome.overflow) {
        await mute(agent, sessionId, cap, state, options)
      } else if (outcome.events.length > 0 && options.notifyChanges()) {
        // `removed` paths are already out of `tracked`, so they carry no time.
        const mtimes = new Map<string, number | undefined>()
        for (const event of outcome.events) mtimes.set(event.path, state.tracked.get(event.path)?.mtime)
        const text = renderInjection(outcome.events, { workspaceRoot: state.root, mtimes })
        if (text !== null) injectNotice(agent, text)
      }

      // One write per round, after every state change this round made.
      options.persistence?.save(sessionId, state)
      reportPersistenceFailure(agent, options, sessionId)
    } catch (error: unknown) {
      // A scan, injection, or persistence failure must never become a turn failure.
      options.log.debug(`fs-watch: scan failed for "${sessionId}": ${String(error)}`)
    }
  })
  return () => { off() }
}

/**
 * Tell the agent once when persistence switched itself off.
 * @param agent - the agent whose turn is closing.
 * @param options - hook options carrying the persistence face.
 * @param sessionId - session id, for the log line.
 */
function reportPersistenceFailure(agent: Agent, options: TurnScanOptions, sessionId: string): void {
  const failure = options.persistence?.takeFailure()
  if (failure === undefined) return
  try {
    injectNotice(agent, failure)
  } catch (error: unknown) {
    options.log.debug(`fs-watch: cannot report the persistence failure for "${sessionId}": ${String(error)}`)
  }
}
