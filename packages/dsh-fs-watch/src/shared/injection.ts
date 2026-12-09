/**
 * Turn one round's events into the text that gets injected.
 *
 * This is the join between the scan loop and the renderer: the loop reports
 * `kind` and `path` only, so display-only facts (size, modification time) are
 * supplied by the caller instead of read here. Nothing is read, no clock is
 * consulted, and an empty round produces no injection at all rather than an
 * empty notice.
 * @module dsh-fs-watch/shared/injection
 */

import { resolve } from 'node:path'
import type { PendingEvent } from '../host/state'
import { summarizeChanges } from './summary'
import type { ChangeEvent } from './summary'

/** What the caller can add to the rendered text. */
export interface InjectionOptions {
  /** Absolute workspace root, used to render paths relative to it. */
  readonly workspaceRoot: string
  /**
   * Modification times in epoch milliseconds, keyed by the event's relative
   * path. A missing entry omits that segment from the line.
   */
  readonly mtimes?: ReadonlyMap<string, number | undefined>
}

/**
 * Render one round of events for injection.
 * @param events - events collected this round, in reporting order.
 * @param options - workspace root and optional display facts.
 * @returns the text to inject, or `null` when there is nothing to report.
 */
export function renderInjection(
  events: readonly PendingEvent[],
  options: InjectionOptions,
): string | null {
  if (events.length === 0) return null
  const changes: ChangeEvent[] = events.map(event => {
    const mtime = options.mtimes?.get(event.path)
    return {
      kind: event.kind,
      // The event carries a workspace-relative path; the renderer derives the
      // display form from an absolute one, so resolve against the root here.
      path: resolve(options.workspaceRoot, event.path),
      ...event.size === undefined ? {} : { size: event.size },
      ...mtime === undefined ? {} : { mtime },
    }
  })
  return summarizeChanges(changes, { workspaceRoot: options.workspaceRoot }).join('\n')
}
