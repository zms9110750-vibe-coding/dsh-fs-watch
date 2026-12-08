/**
 * The Client-callable face of the rule files.
 *
 * The browser half runs in the page and cannot touch the disk, so the panel's
 * only two operations live here as Typert Remote endpoints: read one session's
 * rules, and replace them. Keeping them on a Remote service instead of an HTTP
 * route is the harness-native path — the Gateway discovers this service through
 * `TypertRemoteService` and the Client mounts a descriptor that names the same
 * namespace.
 *
 * Deliberately absent: anything derived from a scan. `matched` is `-1` until the
 * scan loop exists, because a made-up number in the panel would be a lie.
 * @module dsh-fs-watch/host/rule-remote
 */

import type { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import { isMuted } from '../shared/mute'

/** Result of reading one session's rules. */
export interface RuleSnapshot {
  /** Complete rule text as stored. */
  readonly rules: string
  /** Whether the last significant line is the mute rule, so the panel can offer recovery. */
  readonly muted: boolean
}

/** Result of replacing one session's rules. */
export interface RuleWriteResult {
  /** Complete rule text after the write. */
  readonly rules: string
  /** Files the rules currently match; `-1` while no scan exists to answer this. */
  readonly matched: number
}

/** Reported while the scan loop does not exist yet. */
export const MATCHED_UNAVAILABLE = -1

/** Rule file access the remote needs, injected so this module owns no paths. */
export interface RuleRemoteDeps {
  /**
   * Read one session's rule text, creating the file from the initial rules on first use.
   * @param sessionId - owning session id.
   * @returns the rule text.
   */
  readRules(sessionId: string): Promise<string>
  /**
   * Replace one session's rule text.
   * @param sessionId - owning session id.
   * @param rules - complete new rule text.
   */
  writeRules(sessionId: string, rules: string): Promise<void>
}

/**
 * `fsWatchRule` Remote namespace: two endpoints over the session's rule file.
 *
 * Constructing the service registers it on the context; the Gateway picks it up
 * through {@link TypertRemoteService}'s visible binding.
 */
export class RuleRemote extends TypertRemoteService {
  /**
   * @param ctx - plugin context owning the service registration.
   * @param deps - rule file access.
   */
  constructor(ctx: Context, private readonly deps: RuleRemoteDeps) {
    super(ctx, 'fsWatchRule')
  }

  /**
   * Read one session's rules.
   * @param sessionId - owning session id.
   * @returns the stored text and whether it is muted.
   */
  @Remote
  async getRule(sessionId: string): Promise<RuleSnapshot> {
    const rules = await this.deps.readRules(sessionId)
    return { rules, muted: isMuted(rules) }
  }

  /**
   * Replace one session's rules.
   * @param sessionId - owning session id.
   * @param rules - complete new rule text.
   * @returns the stored text and the match count (`-1` until scanning exists).
   */
  @Remote
  async setRule(sessionId: string, rules: string): Promise<RuleWriteResult> {
    await this.deps.writeRules(sessionId, rules)
    return { rules: await this.deps.readRules(sessionId), matched: MATCHED_UNAVAILABLE }
  }
}
