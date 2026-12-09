/**
 * One-at-a-time commit queue for controls that can fire faster than the Host can
 * take writes.
 *
 * A range input reports every pixel of a drag; sending each report to the Host
 * queues dozens of writes and stalls the page. The control therefore keeps its
 * own value while the user moves it and hands only the final value here. While
 * one commit is in flight, further pushes collapse into the last one, so a fast
 * drag still ends on the value the user released at.
 * @module dsh-fs-watch/client/commit-queue
 */

/** Serialized commits over one value type. */
export class SerialCommitQueue<T> {
  private inFlight = false
  private pending: { readonly value: T } | undefined

  /**
   * @param commit - the write to run; it must report its own failures and never reject.
   */
  constructor(private readonly commit: (value: T) => Promise<void>) {}

  /**
   * Request one commit, or remember it as the successor of the running one.
   * @param value - the value to commit.
   */
  push(value: T): void {
    if (this.inFlight) {
      this.pending = { value }
      return
    }
    this.run(value)
  }

  /** Whether a commit is currently running. */
  get busy(): boolean {
    return this.inFlight
  }

  /** Drop a queued successor; the running commit still finishes. */
  dispose(): void {
    this.pending = undefined
  }

  private run(value: T): void {
    this.inFlight = true
    void this.commit(value)
      .catch(() => {})
      .finally(() => {
        this.inFlight = false
        const next = this.pending
        this.pending = undefined
        if (next !== undefined) this.run(next.value)
      })
  }
}
