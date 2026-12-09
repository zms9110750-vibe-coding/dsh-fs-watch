/**
 * The read side of tracking: a successful read clears the path's unread mark,
 * refreshes its recorded facts, and optionally starts tracking it.
 *
 * Without this, an unread path could never be released: only a scan adds to the
 * set, and only a write or an over-limit reset removes from it, so a model that
 * followed the refusal's own advice ("read it first") stayed locked out. The
 * harness's `read` tool is the operation that proves the model has seen the
 * current bytes, which is exactly what the lock waits for.
 *
 * The listener sits on the same `tools/execute` seam as the lock but on the
 * opposite side: it always calls `next()` and never replaces the result, so a
 * read is never intercepted — it only observes that the read succeeded.
 * @module dsh-fs-watch/host/read-track
 */

import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { workspacePathOf } from './lock'
import type { FileProbe, ObservedFile } from './probe'
import type { SessionState, SessionStates } from './sessions'

/** Tools whose successful call means the model has read the file. */
export const READ_TOOL_NAMES: readonly string[] = ['read', 'read_image']

/** Argument carrying the read target. */
export const READ_PATH_PARAMETER = 'file_path'

/** Where the read side reports problems it can absorb. */
export interface ReadTrackLog {
  /**
   * Record one non-fatal problem.
   * @param message - what failed.
   */
  debug(message: string): void
}

/** What the read side needs from the plugin. */
export interface ReadTrackOptions {
  /** Session state registry; only main sessions have entries. */
  readonly sessions: SessionStates
  /** Source of file facts, used to refresh the recorded observation. */
  readonly probe: FileProbe
  /** Whether reading a file may start tracking it. */
  readonly autoTrackRead: () => boolean
  /** Log sink. */
  readonly log: ReadTrackLog
}

/**
 * The read target of one tool call, when the call is a read.
 * @param toolName - the executed tool's name.
 * @param args - its parsed arguments.
 * @returns the raw path, or `undefined` for another tool or a malformed call.
 */
export function readPathOf(toolName: string, args: unknown): string | undefined {
  if (!READ_TOOL_NAMES.includes(toolName)) return undefined
  if (typeof args !== 'object' || args === null) return undefined
  const value = (args as Record<string, unknown>)[READ_PATH_PARAMETER]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Apply the effect of a successful read.
 *
 * Order matters: the unread mark is cleared first, because it is the promise the
 * refusal text made. The recorded facts are refreshed only when the file can be
 * observed; without a fresh observation the next scan would compare an external
 * edit against a stale snapshot and might miss it.
 * @param probe - source of file facts.
 * @param state - the owning session's state.
 * @param rawPath - the tool argument as the model wrote it.
 * @param autoTrack - whether a read may start tracking an untracked path.
 * @param log - log sink.
 */
export async function alignAfterRead(
  probe: FileProbe,
  state: SessionState,
  rawPath: string,
  autoTrack: boolean,
  log: ReadTrackLog,
): Promise<void> {
  const path = workspacePathOf(state.root, rawPath)
  // A read outside the workspace says nothing about a tracked path.
  if (path === undefined) return
  state.unread.remove(path)
  let observed: ObservedFile | null
  try {
    observed = await probe.observe(state.root, path)
  } catch (error: unknown) {
    log.debug(`fs-watch: cannot refresh "${path}" after a read: ${String(error)}`)
    return
  }
  if (observed === null) return
  if (autoTrack || state.tracked.has(path)) state.tracked.set(path, observed)
}

/**
 * Register the read-side listener.
 * @param ctx - plugin context; the listener is its effect.
 * @param options - registry, probe, and the read-tracking switch.
 * @returns the disposer that removes the listener.
 */
export function registerReadTracking(ctx: Context, options: ReadTrackOptions): () => void {
  const off = ctx.on('tools/execute', async (exec, next): Promise<ToolExecutionResult> => {
    // Always dispatch: this listener observes, it never gates.
    const result = await next()
    if (result.isError) return result
    const rawPath = readPathOf(exec.name, exec.arguments)
    if (rawPath === undefined) return result
    const agent = exec.agent
    const state = agent === undefined ? undefined : options.sessions.get(String(agent.id))
    if (state === undefined) return result
    try {
      await alignAfterRead(options.probe, state, rawPath, options.autoTrackRead(), options.log)
    } catch (error: unknown) {
      // A read must never fail because our bookkeeping did.
      options.log.debug(`fs-watch: read tracking failed for "${rawPath}": ${String(error)}`)
    }
    return result
  })
  return () => { off() }
}
