/**
 * The driver around one scan round: run it, then fold its outcome into the
 * session's state.
 *
 * `runScan` reports what it saw; this module owns the state transitions that
 * follow, and nothing else. Two of them are load-bearing:
 *
 * - A discovered file enters tracking without becoming unread. Being new is an
 *   announcement, not an obligation to read.
 * - A changed file becomes unread and stays so until the model reads it, which is
 *   the whole point of the write lock.
 *
 * Overflow is passed straight through. This batch does not run the mute flow —
 * appending the mute rule, clearing both sets, and injecting the explanation all
 * belong to the caller that owns text and injection.
 * @module dsh-fs-watch/host/scan-driver
 */

import type { ObservedFile } from './probe'
import type { FileProbe } from './probe'
import { runScan } from './scan'
import type { PendingEvent } from './state'
import type { SessionState } from './sessions'

/** What one driven round produced. */
export interface DriveResult {
  /** Events the round reported, deduped, in tool-result order. */
  readonly events: PendingEvent[]
  /** Whether an addition crossed the cap; the caller must run the mute flow. */
  readonly overflow: boolean
}

/** Runs scan rounds for one session state. */
export class ScanDriver {
  /**
   * @param probe - source of file facts.
   */
  constructor(private readonly probe: FileProbe) {}

  /**
   * Scan once and fold the result into the state.
   * @param state - the session's state, updated in place.
   * @param ruleText - the session's current rule text.
   * @param cap - normalized tracking cap.
   * @returns the events to report and whether the round overflowed.
   */
  async runOnce(state: SessionState, ruleText: string, cap: number): Promise<DriveResult> {
    const result = await runScan({
      root: state.root,
      ruleText,
      probe: this.probe,
      tracked: state.tracked,
      baseline: state.baseline,
      cap,
    })

    // Adopt the round's tracked map wholesale: it already drops removed paths,
    // refreshes changed ones, and holds the additions that fit under the cap.
    state.tracked.clear()
    for (const [path, observation] of result.trackedAfter) state.tracked.set(path, observation)

    for (const event of result.events) {
      switch (event.kind) {
        case 'changed':
          // A change invalidates whatever the model last saw.
          state.unread.add(event.path)
          break
        case 'removed':
          // Nothing left to read.
          state.unread.remove(event.path)
          break
        case 'added':
          // Newly discovered: reported, but not owed a read.
          break
      }
    }

    return { events: result.events, overflow: result.overflow }
  }

  /**
   * Read one tracked observation without scanning.
   * @param state - the session's state.
   * @param path - workspace-relative POSIX path.
   * @returns the current observation, or `null` when it no longer exists.
   */
  observe(state: SessionState, path: string): Promise<ObservedFile | null> {
    return this.probe.observe(state.root, path)
  }
}
