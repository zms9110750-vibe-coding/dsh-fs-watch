/**
 * The plugin's runtime context: the same mechanism DSH itself uses for
 * `runtime-context`, `time-context` and `user-approval`.
 *
 * A `systemPrompt.context()` contribution is assembled before every model
 * request (`dsh-agent-loop/src/agent.ts:452` refreshes it per attempt) and lands
 * in the step's context as a `runtime-context` snapshot message, so the model sees
 * it while answering instead of meeting it after the answer. The loop also owns
 * deduplication and supersession, so this plugin keeps no "what did I already
 * say" state.
 *
 * Returning `''` contributes nothing: no empty block appears in the transcript.
 * @module dsh-fs-watch/host/runtime-context
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { takeContextText } from './context-text'
import type { SessionStates } from './sessions'

/** Context name; unique within its layer. */
export const RUNTIME_CONTEXT_NAME = 'fs-watch'

/** Sort order: after the harness's own operational contexts. */
export const RUNTIME_CONTEXT_ORDER = 900

/** What the contribution needs from the plugin. */
export interface RuntimeContextOptions {
  /** Session state registry; only main sessions have entries. */
  readonly sessions: SessionStates
}

/**
 * Register the context contribution.
 * @param ctx - plugin context; the registration is its effect.
 * @param options - the state registry to read from.
 * @returns the Cordis effect disposer.
 */
export function registerRuntimeContext(ctx: Context, options: RuntimeContextOptions): () => void {
  return ctx.systemPrompt.context({
    name: RUNTIME_CONTEXT_NAME,
    order: RUNTIME_CONTEXT_ORDER,
    interpolate: false,
    text: (assembly) => {
      const agent = assembly.agent
      if (agent === undefined) return ''
      const state = options.sessions.get(String(agent.id))
      return state === undefined ? '' : takeContextText(state)
    },
  })
}
