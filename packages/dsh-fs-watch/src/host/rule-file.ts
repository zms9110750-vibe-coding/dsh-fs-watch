/**
 * One rule file per session: read it, write it, and create it lazily.
 *
 * Creation is lazy on purpose. A session that never looks at its rules must not
 * leave a file behind, and the first read (or the first scan) is exactly when
 * the session's rule text has to exist. Writes are verbatim: this module is not
 * the place that normalizes or validates rule text.
 * @module dsh-fs-watch/host/rule-file
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { ruleFilePath } from './paths'

/** Whether a thrown value is a missing-file error. */
function isNotFound(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT'
}

/**
 * Read one session's rule text, creating the file from the configured initial
 * rules on first use.
 * @param sessionId - owning session id.
 * @param initialRule - rule text a newly created file is seeded with.
 * @returns the rule text.
 */
export async function readRuleText(sessionId: string, initialRule: string): Promise<string> {
  const file = ruleFilePath(sessionId)
  try {
    return await readFile(file, 'utf8')
  } catch (error: unknown) {
    if (!isNotFound(error)) throw error
  }
  await writeRuleText(sessionId, initialRule)
  return initialRule
}

/**
 * Replace one session's rule text.
 * @param sessionId - owning session id.
 * @param ruleText - complete new rule text, written verbatim.
 */
export async function writeRuleText(sessionId: string, ruleText: string): Promise<void> {
  const file = ruleFilePath(sessionId)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, ruleText, 'utf8')
}
