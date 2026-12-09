/**
 * The file-fact port the scan loop runs on.
 *
 * The loop must not know how file facts are obtained. Two candidate seams exist
 * (the composed filesystem and a direct filesystem read) and they disagree on
 * what they can report — one has no modification time at all — so the loop talks
 * to this port and each seam becomes an adapter. Nothing in this module touches
 * a filesystem.
 * @module dsh-fs-watch/host/probe
 */

/** What one observation of an existing file reports. */
export interface ObservedFile {
  /**
   * Change detection fingerprint: any opaque value that tells two versions of
   * the same file apart. The loop only compares it for equality.
   */
  readonly fingerprint: string
  /** Byte size, reported so a change notice can show the previous value. */
  readonly size: number
  /** Modification time in epoch milliseconds, kept for the same reason. */
  readonly mtimeMs: number
}

/** Source of file facts for one workspace. */
export interface FileProbe {
  /**
   * Recursively list every regular file inside the workspace.
   *
   * Directories are not yielded, symbolic links are not followed, and each
   * result is a POSIX path relative to `root`.
   * @param root - absolute workspace root.
   * @returns the relative paths, in any order.
   */
  listFiles(root: string): AsyncIterable<string>

  /**
   * Observe one path.
   * @param root - absolute workspace root.
   * @param relPath - POSIX path relative to `root`.
   * @returns the observation, or `null` when the file does not exist.
   */
  observe(root: string, relPath: string): Promise<ObservedFile | null>
}
