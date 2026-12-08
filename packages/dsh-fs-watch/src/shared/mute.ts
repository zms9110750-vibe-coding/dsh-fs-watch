/**
 * The mute rule, as a pure text operation.
 *
 * When the tracking cap is crossed the plugin appends `!**` to the end of the
 * session's rules and then clears tracking. The order is load-bearing: appending
 * first means the next scan matches nothing, so the plugin cannot loop
 * "rescan → overflow → clear" forever. `!**` (not `!*`) is required because `*`
 * does not cross directory levels.
 *
 * The operation is idempotent and only ever touches the end: an already-muted
 * rule text is returned byte-for-byte unchanged, and no existing line is removed
 * or reordered. Recovery is therefore always the same edit — delete the trailing
 * `!**`, or write narrower patterns after it.
 * @module dsh-fs-watch/shared/mute
 */

import { ruleLines } from './rules'

/** The rule line that excludes everything below the workspace root. */
export const MUTE_RULE = '!**'

/**
 * Whether the last significant rule line is the mute rule.
 * @param ruleText - raw rule file contents.
 * @returns whether the rules already end muted.
 */
export function isMuted(ruleText: string): boolean {
  return ruleLines(ruleText).at(-1) === MUTE_RULE
}

/**
 * Append the mute rule at the end of the rule text, unless it is already last.
 *
 * The original text is preserved up to its trailing whitespace, so nothing the
 * user wrote is dropped and the appended line stays visible.
 * @param ruleText - raw rule file contents.
 * @returns the rule text ending with {@link MUTE_RULE}.
 */
export function withMuteRule(ruleText: string): string {
  if (isMuted(ruleText)) return ruleText
  const body = ruleText.replace(/\s+$/u, '')
  return body.length === 0 ? MUTE_RULE : `${body}\n${MUTE_RULE}`
}

/**
 * Drop the trailing mute rule, leaving every other line untouched.
 *
 * This is the recovery edit the panel offers: the mute rule is removed from the
 * end and nothing else is rewritten, so rules the user added after it survive.
 * @param ruleText - raw rule file contents.
 * @returns the rule text without its trailing mute line.
 */
export function withoutMuteRule(ruleText: string): string {
  if (!isMuted(ruleText)) return ruleText
  const lines = ruleText
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
  while (lines.length > 0 && (lines.at(-1) ?? '').trim().length === 0) lines.pop()
  lines.pop()
  return lines.join('\n').replace(/\s+$/u, '')
}
