/**
 * `FileProbe` over the local filesystem.
 *
 * The scan loop asks for facts, not for a filesystem; this adapter supplies them
 * with `node:fs` because the workspace is a local directory and the rule matcher
 * only ever names local relative paths. Symbolic links are never followed: a
 * link's target may sit outside the workspace, so a link is neither listed nor
 * observed.
 *
 * Failures are per entry, not per round: an unreadable directory is skipped with
 * a log line, and an unreadable file observes as absent, so one bad subtree
 * cannot stop a scan.
 * @module dsh-fs-watch/host/node-probe
 */

import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { FileProbe, ObservedFile } from './probe'

/** Where this adapter reports skipped entries. */
export interface ProbeLog {
  /**
   * Record one skipped path.
   * @param message - what was skipped and why.
   */
  debug(message: string): void
}

/** Error code reader for the `node:fs` failures this adapter tolerates. */
function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string'
    ? error.code
    : undefined
}

/**
 * Map one stat result to the facts the loop compares.
 *
 * `mtimeMs` is truncated to whole milliseconds: a filesystem may report finer
 * resolution, but sub-millisecond differences tell "did it change" nothing and
 * would otherwise be carried through storage as floats. Truncation is used rather
 * than rounding because it only discards the fraction, with no dependence on a
 * particular rounding convention.
 * @param info - the minimum a stat result must provide.
 * @returns the observation.
 */
export function factsOf(info: { readonly size: number; readonly mtimeMs: number }): ObservedFile {
  return { size: info.size, mtimeMs: Math.trunc(info.mtimeMs) }
}

/** FileProbe implementation over `node:fs`. */
export class NodeFileProbe implements FileProbe {
  /**
   * @param log - receives one line per skipped entry; defaults to silence.
   */
  constructor(private readonly log: ProbeLog = { debug: () => {} }) {}

  async *listFiles(root: string): AsyncIterable<string> {
    yield* this.walk(root, '')
  }

  async observe(root: string, relPath: string): Promise<ObservedFile | null> {
    const absolute = join(root, ...relPath.split('/'))
    let info
    try {
      // `lstat` so a link is seen as a link instead of its target.
      info = await lstat(absolute)
    } catch (error: unknown) {
      if (codeOf(error) !== 'ENOENT') this.log.debug(`fs-watch: cannot observe ${relPath}: ${codeOf(error) ?? 'error'}`)
      return null
    }
    if (!info.isFile()) return null
    return factsOf(info)
  }

  /**
   * Walk one directory, yielding regular files as workspace-relative POSIX paths.
   * @param absoluteDir - directory to read.
   * @param relativeDir - its POSIX path relative to the workspace root ('' at the root).
   */
  private async *walk(absoluteDir: string, relativeDir: string): AsyncIterable<string> {
    let entries
    try {
      entries = await readdir(absoluteDir, { withFileTypes: true })
    } catch (error: unknown) {
      this.log.debug(`fs-watch: skipping unreadable directory "${relativeDir || '.'}": ${codeOf(error) ?? 'error'}`)
      return
    }
    for (const entry of entries) {
      const relative = relativeDir === '' ? entry.name : `${relativeDir}/${entry.name}`
      const absolute = join(absoluteDir, entry.name)
      let info
      try {
        info = await lstat(absolute)
      } catch (error: unknown) {
        this.log.debug(`fs-watch: skipping "${relative}": ${codeOf(error) ?? 'error'}`)
        continue
      }
      if (info.isSymbolicLink()) continue
      if (info.isDirectory()) {
        yield* this.walk(absolute, relative)
        continue
      }
      if (info.isFile()) yield relative
    }
  }
}
