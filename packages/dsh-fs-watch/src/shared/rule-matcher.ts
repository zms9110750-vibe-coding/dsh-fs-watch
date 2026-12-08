/**
 * The rule matcher: one inclusion table, evaluated one line at a time.
 *
 * Why not hand the whole rule text to `ignore` at once: `ignore` implements
 * `.gitignore`'s parent-directory rule — once a directory is excluded, nothing
 * inside it can be re-included. With a leading match-everything line every
 * directory is excluded, so a later temp-file negation would never reach a
 * nested temp file, and the dot-directory negation would never reach a root dot
 * directory. That destroys the inclusion-table meaning the design needs.
 *
 * So each significant line compiles into its own single-pattern `ignore`
 * instance, every line is tested independently, and the LAST line that matches
 * decides. Polarity comes from the line itself: a leading `!` means exclude,
 * anything else means include. This keeps `ignore`'s single-line matching
 * semantics (wildcards, `**`, trailing-slash directory patterns) while dropping
 * only its cross-line parent propagation.
 *
 * No line matches → the path is not included (an empty rule set includes
 * nothing).
 * @module dsh-fs-watch/shared/rule-matcher
 */

import { isAbsolute } from 'node:path'
import ignore from 'ignore'
import type { Ignore } from 'ignore'
import { ruleLines, toPosixPath } from './rules'

/** One compiled rule line. */
interface CompiledRule {
  /** Whether a match on this line includes the path. */
  readonly include: boolean
  /** Single-pattern matcher; its `ignores()` means "this line matches". */
  readonly table: Ignore
}

/** Result of compiling one rule text. */
export interface RuleMatcher {
  /** The rule text this matcher was built from, unmodified. */
  readonly ruleText: string
  /** Number of significant lines in the rule text. */
  readonly ruleCount: number
  /**
   * Whether one workspace-relative POSIX path is included by the rules.
   * @param relativePosixPath - path relative to the workspace root, forward slashes, no leading `./`.
   * @returns whether the path is included.
   * @throws when given an absolute path: rules only describe paths inside the workspace.
   */
  matches(relativePosixPath: string): boolean
}

/** Windows drive prefix, which `path.isAbsolute` does not catch off Windows. */
const WINDOWS_ABS = /^[A-Za-z]:[\\/]/

/**
 * Reject paths that are not workspace-relative. A caller that has an absolute
 * path must derive the relative one first; silently matching an absolute path
 * would let a rule set describe something outside the workspace.
 * @param path - candidate path.
 * @throws when the path is absolute.
 */
function assertRelative(path: string): void {
  if (isAbsolute(path) || WINDOWS_ABS.test(path)) {
    throw new Error(
      `rule matching takes workspace-relative paths; call workspaceRelative() first (got ${JSON.stringify(path)})`,
    )
  }
}

/**
 * Compile rule text into a matcher.
 * @param ruleText - raw rule file contents.
 * @returns the compiled matcher.
 */
export function createRuleMatcher(ruleText: string): RuleMatcher {
  const compiled: CompiledRule[] = []
  for (const line of ruleLines(ruleText)) {
    const include = !line.startsWith('!')
    const pattern = include ? line : line.slice(1)
    // A bare `!` (or a line that is only whitespace after it) carries no pattern.
    if (pattern.trim().length === 0) continue
    compiled.push({ include, table: ignore().add([pattern]) })
  }
  return {
    ruleText,
    ruleCount: compiled.length,
    matches(relativePosixPath: string): boolean {
      assertRelative(relativePosixPath)
      if (compiled.length === 0) return false
      const candidate = toPosixPath(relativePosixPath).replace(/^\.\//, '')
      // The workspace root itself is not a file and is never included.
      if (candidate.length === 0) return false
      let included = false
      for (const rule of compiled) {
        if (rule.table.ignores(candidate)) included = rule.include
      }
      return included
    },
  }
}
