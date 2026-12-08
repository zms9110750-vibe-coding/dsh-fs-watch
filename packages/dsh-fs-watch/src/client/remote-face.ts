/**
 * The narrow Client face the panel calls.
 *
 * `ctx.remote` gains a namespace per mounted descriptor, but that namespace is
 * not part of the generated type map for this package, so the face is declared
 * here and looked up by service name at call time. A Remote call never rejects
 * for an application-level failure: the result carries it.
 * @module dsh-fs-watch/client/remote-face
 */

import type {} from '@deepseek-ai/dsh-api-remotes/client'

/** One read result. */
export interface RuleSnapshot {
  /** Complete rule text as stored. */
  readonly rules: string
  /** Whether the last significant line is the mute rule. */
  readonly muted: boolean
}

/** One write result. */
export interface RuleWriteResult {
  /** Complete rule text after the write. */
  readonly rules: string
  /** Match count; `-1` while no scan exists. */
  readonly matched: number
}

/** The two endpoints, as the browser reaches them. */
export interface RuleRemoteFace {
  /**
   * Read one session's rules.
   * @param sessionId - owning session id.
   * @returns the carried result.
   */
  getRule(sessionId: string): Promise<import('@deepseek-ai/dsh-api-remotes/client').RemoteResult<RuleSnapshot>>
  /**
   * Replace one session's rules.
   * @param sessionId - owning session id.
   * @param rules - complete new rule text.
   * @returns the carried result.
   */
  setRule(sessionId: string, rules: string): Promise<import('@deepseek-ai/dsh-api-remotes/client').RemoteResult<RuleWriteResult>>
}
