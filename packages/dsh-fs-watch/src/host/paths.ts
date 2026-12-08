/**
 * Every path this plugin owns, derived from one place.
 *
 * `@deepseek-ai/dsh-home-paths` is the sanctioned way to locate harness user
 * data, and it resolves `$DSH_HOME` (or `~/.dsh`) the same way the rest of the
 * installation does. Nothing here is duplicated in a patch expression: the
 * bundle patch carries no path at all.
 * @module dsh-fs-watch/host/paths
 */

import { join } from 'node:path'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'

/** Characters a session id may contain in a rule file name. */
const SAFE_SESSION_ID = /^[A-Za-z0-9._-]+$/

/**
 * The plugin's data directory under the harness home.
 * @param dataDir - explicit directory, used by tests and by any future
 * deployment override; omitted keeps the harness home resolution.
 * @returns absolute directory path; it is not created here.
 */
export function pluginDataDir(dataDir?: string): string {
  return dataDir ?? dshHomePath('fs-watch')
}

/**
 * Path of the plugin's SQLite state database.
 * @param dataDir - explicit data directory; omitted keeps the harness home resolution.
 * @returns absolute file path; it is not created here.
 */
export function watchDbPath(dataDir?: string): string {
  return join(pluginDataDir(dataDir), 'watch.db')
}

/**
 * Directory holding one rule file per session.
 * @returns absolute directory path; it is not created here.
 */
export function rulesDir(): string {
  return join(pluginDataDir(), 'rules')
}

/**
 * Whether an id can be used verbatim as a rule file name. Session ids are
 * UUIDs in practice, but a rule file name must never be able to escape
 * {@link rulesDir}.
 * @param sessionId - candidate session id.
 * @returns whether the id is a safe single path segment.
 */
export function isSafeSessionId(sessionId: string): boolean {
  return SAFE_SESSION_ID.test(sessionId) && sessionId !== '.' && sessionId !== '..'
}

/**
 * Path of one session's rule file.
 * @param sessionId - owning session id.
 * @returns absolute file path.
 * @throws when the session id is not a safe single path segment.
 */
export function ruleFilePath(sessionId: string): string {
  if (!isSafeSessionId(sessionId)) {
    throw new Error(`session id ${JSON.stringify(sessionId)} cannot name a rule file`)
  }
  return join(rulesDir(), `${sessionId}.rule`)
}
