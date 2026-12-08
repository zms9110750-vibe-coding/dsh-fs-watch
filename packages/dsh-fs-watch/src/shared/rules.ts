/**
 * Rule text canonicalization, fingerprinting, and workspace-relative path
 * derivation. Everything here is pure so the scan loop, the rule tool, and the
 * tests share exactly one definition of "the same rules" and "inside the
 * workspace".
 * @module dsh-fs-watch/shared/rules
 */

import { createHash } from 'node:crypto'
import { relative, resolve, sep } from 'node:path'

/**
 * Factory rule text: include everything, then exclude temp files and every
 * dot-directory. Kept verbatim from the design so a fresh session and the
 * documented default cannot drift.
 */
export const DEFAULT_RULE_TEXT = '**\n!*.tmp\n!*.temp\n!**/.*/**'

/** Remove a leading UTF-8 BOM; a BOM would otherwise become part of the first pattern. */
export function stripBom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
}

/**
 * The lines that carry meaning: BOM stripped, line endings unified to LF,
 * each line trimmed, blank lines dropped.
 * @param text - raw rule file contents.
 * @returns the significant lines in order.
 */
export function ruleLines(text: string): string[] {
  return stripBom(text)
    .replaceAll('\r\n', '\n')
    .replaceAll('\r', '\n')
    .split('\n')
    .map(line => line.trim())
    .filter(line => line.length > 0)
}

/**
 * Canonical rule text: the significant lines joined with LF. This is the form
 * that gets hashed, so whitespace-only edits never look like a rule change.
 * @param text - raw rule file contents.
 * @returns the canonical text.
 */
export function normalizeRuleText(text: string): string {
  return ruleLines(text).join('\n')
}

/**
 * Stable fingerprint of the normalized rules. Two sessions with the same
 * effective rules produce the same hash regardless of line endings or padding.
 * @param text - raw rule file contents.
 * @returns lowercase hex SHA-256.
 */
export function hashRuleText(text: string): string {
  return createHash('sha256').update(normalizeRuleText(text), 'utf8').digest('hex')
}

/** Convert a path to forward slashes, the only form the matcher accepts. */
export function toPosixPath(path: string): string {
  return path.replaceAll('\\', '/')
}

/** Options for {@link workspaceRelative}. */
export interface WorkspaceRelativeOptions {
  /**
   * Compare the root and the target case-insensitively. Defaults to true on
   * Windows, where `C:\Repo` and `c:\repo` are the same directory.
   */
  caseInsensitive?: boolean
}

/**
 * Path of one file relative to the workspace root, in POSIX form.
 *
 * The workspace root itself yields `''`; a path outside the root yields
 * `undefined`. Callers must not feed an outside path to the rule matcher:
 * rules only ever describe paths inside the workspace.
 * @param workspaceRoot - the session's workspace directory.
 * @param absolutePath - the path to relativize.
 * @param options - case-folding override.
 * @returns the relative POSIX path, `''` for the root, or `undefined` when outside.
 */
export function workspaceRelative(
  workspaceRoot: string,
  absolutePath: string,
  options: WorkspaceRelativeOptions = {},
): string | undefined {
  const root = resolve(workspaceRoot)
  const target = resolve(absolutePath)
  const insensitive = options.caseInsensitive ?? process.platform === 'win32'
  const comparableRoot = insensitive ? root.toLowerCase() : root
  const comparableTarget = insensitive ? target.toLowerCase() : target
  if (comparableTarget === comparableRoot) return ''
  const prefix = comparableRoot.endsWith(sep) ? comparableRoot : `${comparableRoot}${sep}`
  if (!comparableTarget.startsWith(prefix)) return undefined
  return toPosixPath(relative(root, target))
}
