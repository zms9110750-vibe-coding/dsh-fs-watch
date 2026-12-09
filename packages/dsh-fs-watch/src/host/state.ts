/**
 * Session state that is pure data and pure decisions — no clock, no filesystem,
 * no DSH API.
 *
 * Everything here answers a question the scan loop will ask later: which paths
 * owe a read, whether one more addition fits the cap, what appeared since the
 * previous round, and which of two reports about the same path wins. Keeping
 * these out of the loop means the loop's eventual wiring is only about ordering
 * I/O, and these rules stay testable on their own.
 * @module dsh-fs-watch/host/state
 */

/** Unread-path set: the only input to the write lock. */
export class UnreadSet {
  private readonly paths = new Set<string>()

  /**
   * Mark one path as owing a read.
   * @param path - path to mark.
   * @returns whether the path was newly added.
   */
  add(path: string): boolean {
    if (this.paths.has(path)) return false
    this.paths.add(path)
    return true
  }

  /**
   * Clear one path's mark.
   * @param path - path to clear.
   * @returns whether the path was marked.
   */
  remove(path: string): boolean {
    return this.paths.delete(path)
  }

  /**
   * Whether one path owes a read.
   * @param path - path to test.
   * @returns whether it is marked.
   */
  has(path: string): boolean {
    return this.paths.has(path)
  }

  /**
   * Snapshot of every unread path, sorted by code point.
   * @returns a new array with a stable order.
   */
  list(): string[] {
    return [...this.paths].sort(compareCodePoints)
  }

  /** Drop every mark. */
  clear(): void {
    this.paths.clear()
  }

  /** Number of marked paths. */
  get size(): number {
    return this.paths.size
  }
}

/** What one addition attempt does to the tracked set. */
import type { FileFact } from '../shared/summary'

export type AddOutcome = 'added' | 'duplicate' | 'overflow'

/**
 * Decide one addition against the cap.
 *
 * The caller asks this before every addition and stops on `'overflow'`, so the
 * count it reports is the cap itself rather than a full traversal total.
 * @param currentSize - paths tracked right now.
 * @param alreadyPresent - whether the path being added is already tracked.
 * @param cap - the normalized tracking cap.
 * @returns what the addition would do.
 */
export function decideAdd(currentSize: number, alreadyPresent: boolean, cap: number): AddOutcome {
  // A path already in the set consumes no new budget, so it can never overflow.
  if (alreadyPresent) return 'duplicate'
  if (currentSize + 1 > cap) return 'overflow'
  return 'added'
}

/**
 * The previous round's matched set, paired with the rule hash it was
 * produced under.
 *
 * The hash is what makes a comparison legal: a different rule text means
 * the old hit set describes a different question, so the next round must rebuild
 * silently instead of reporting every difference as a new file.
 */
export class MatchBaseline {
  private hits = new Set<string>()
  private hash: string | undefined

  /**
   * Replace the baseline, recording the rules it belongs to.
   * @param paths - every path the round matched.
   * @param ruleHash - hash of the rule text that produced them.
   */
  reset(paths: readonly string[], ruleHash: string): void {
    this.hits = new Set(paths)
    this.hash = ruleHash
  }

  /** Hash of the rules the baseline was built under, if it exists. */
  get ruleHash(): string | undefined {
    return this.hash
  }

  /** Whether a baseline exists at all. */
  get ready(): boolean {
    return this.hash !== undefined
  }

  /**
   * Whether the current rules may be compared against the baseline.
   * @param currentRuleHash - hash of the rules about to be used.
   * @returns whether a diff is meaningful.
   */
  shouldCompare(currentRuleHash: string): boolean {
    return this.ready && this.hash === currentRuleHash
  }

  /**
   * Paths present now but not in the baseline, sorted by code point.
   *
   * Only meaningful when {@link shouldCompare} agreed; without a baseline there
   * is nothing to diff against and the answer is empty, which is what makes a
   * first round rebuild silently instead of reporting the whole workspace.
   * @param current - every path the current round matched.
   * @returns the added paths.
   */
  diffAdded(current: readonly string[]): string[] {
    if (!this.ready) return []
    const added: string[] = []
    for (const path of current) {
      if (!this.hits.has(path)) added.push(path)
    }
    return added.sort(compareCodePoints)
  }

  /**
   * Store this round's hits as the next baseline. The hash is untouched:
   * the rules did not change, only what they matched.
   * @param current - every path the current round matched.
   */
  update(current: readonly string[]): void {
    this.hits = new Set(current)
  }
}

/** The three kinds of change the plugin reports. */
export type EventChangeKind = 'added' | 'removed' | 'changed'

/** One change waiting to be reported, with both versions of the file. */
export interface PendingEvent {
  /** Which kind of change this is. */
  readonly kind: EventChangeKind
  /** Absolute path of the file. */
  readonly path: string
  /** Which source produced it. */
  readonly origin: 'scan' | 'report'
  /** The version before the change; `null` for an addition. */
  readonly before: FileFact | null
  /** The version after the change; `null` for a removal. */
  readonly after: FileFact | null
}

/**
 * Whether two observations describe the same version of a file.
 *
 * Compared field by field on purpose: a serialized comparison would depend on
 * key order, and a digest would be one more value to keep in sync.
 * @param left - earlier observation.
 * @param right - later observation.
 * @returns whether size and modification time both agree.
 */
export function sameFact(
  left: { readonly size: number; readonly mtimeMs: number },
  right: { readonly size: number; readonly mtimeMs: number },
): boolean {
  return left.size === right.size && left.mtimeMs === right.mtimeMs
}
/** Code-point ordering, identical on every machine. */
function compareCodePoints(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * Keep one event per path for this round.
 *
 * A scan discovers; an external `reportAdded` announces. When both describe the
 * same path in the same round, the scan wins because it is the one that can also
 * carry the change kind it observed. Within one origin the first event wins, and
 * the output keeps the order in which paths first appeared so a report does not
 * reshuffle because of which source won.
 * @param events - events collected during one round, in arrival order.
 * @returns a new array with at most one event per path.
 */
export function dedupeEvents(events: readonly PendingEvent[]): PendingEvent[] {
  const result: PendingEvent[] = []
  const indexByPath = new Map<string, number>()
  for (const event of events) {
    const index = indexByPath.get(event.path)
    if (index === undefined) {
      indexByPath.set(event.path, result.length)
      result.push(event)
      continue
    }
    const current = result[index]
    if (current !== undefined && current.origin === 'report' && event.origin === 'scan') {
      result[index] = event
    }
  }
  return result
}
