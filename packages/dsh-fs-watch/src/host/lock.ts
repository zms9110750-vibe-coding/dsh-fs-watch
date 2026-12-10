/**
 * The write lock: refuse a mutating tool call whose target the model has not read
 * since it changed.
 *
 * The gate sits on the `tools/execute` waterfall rather than on the `fs/*` intent
 * events. The intent events are the narrower seam, but the tool pipeline wraps a
 * policy denial as `Error: <reason>` (`dsh-tools/src/pipeline.ts:220-224`), and the
 * approved wording has to reach the model verbatim. A `tools/execute` listener may
 * return a result without calling `next()`, which skips the tool body entirely and
 * makes its `content` the model-facing tool result unchanged
 * (`pipeline.ts:578-587`). The trade-off is that the call never reaches listeners
 * registered after this one.
 *
 * Only the tools that take one file path are gated: `write` and `edit`, both with
 * a `file_path` argument (`dsh-tool-fs/src/write.ts:74-90`, `edit.ts:86-104`). The
 * build ships no `delete` tool, and `apply_patch` carries paths inside patch text,
 * so neither is gated here — see the delivery report.
 *
 * A blocked call changes nothing: no tracking, no unread edit. An allowed call is
 * passed through untouched; whatever it changes becomes visible on the next scan.
 * @module dsh-fs-watch/host/lock
 */

import { isAbsolute, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolExecutionFailure, ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import { WRITE_LOCKED_MESSAGE } from '../shared/messages'
import { workspaceRelative } from '../shared/rules'
import type { FileProbe } from './probe'
import type { SessionState, SessionStates } from './sessions'

/** Tools this lock gates. */
export const LOCKED_TOOL_NAMES: readonly string[] = ['write', 'edit']

/** The single-path argument both gated tools declare. */
export const LOCKED_PATH_PARAMETER = 'file_path'

/** Windows drive prefix, which `path.isAbsolute` does not catch off Windows. */
const WINDOWS_ABS = /^[A-Za-z]:[\\/]/

/** What the lock decided for one path. */
export type LockDecision = 'allow' | 'block'

/**
 * The path arguments one execution carries, if it is a gated tool.
 * @param toolName - the execution's tool name.
 * @param args - its parsed arguments, however shaped.
 * @returns the declared paths; empty for a tool this lock does not gate.
 */
export function lockedPaths(toolName: string, args: unknown): string[] {
  if (!LOCKED_TOOL_NAMES.includes(toolName)) return []
  if (typeof args !== 'object' || args === null) return []
  const value: unknown = Reflect.get(args, LOCKED_PATH_PARAMETER)
  return typeof value === 'string' && value.length > 0 ? [value] : []
}

/**
 * Workspace-relative POSIX form of a tool argument, or `undefined` when the path
 * is outside the workspace (the unread set only ever holds workspace paths).
 * @param root - absolute workspace root.
 * @param rawPath - the argument as the model wrote it.
 * @returns the relative path, or `undefined` outside the workspace.
 */
export function workspacePathOf(root: string, rawPath: string): string | undefined {
  if (rawPath.length === 0) return undefined
  // Treat both separators as separators on every host. The model may write
  // `src\a.ts` even when the workspace sits on a POSIX filesystem; without this
  // the same argument would be one literal file name on POSIX but a traversal
  // on Windows, so the lock would behave differently per platform.
  const normalized = rawPath.replaceAll('\\', '/')
  // Resolve relative arguments against the workspace root so `..` segments are
  // normalized and a path that escapes is recognized as outside.
  const absolute = isAbsolute(normalized) || WINDOWS_ABS.test(normalized) ? normalized : resolve(root, normalized)
  const relative = workspaceRelative(root, absolute)
  return relative === undefined || relative.length === 0 ? undefined : relative
}

/**
 * Decide one path against the session's unread set.
 * @param state - the owning session's state.
 * @param rawPath - the argument as the model wrote it.
 * @returns whether the write is allowed.
 */
export function decideWriteLock(state: SessionState, rawPath: string): LockDecision {
  const path = workspacePathOf(state.root, rawPath)
  if (path === undefined) return 'allow'
  return state.unread.has(path) ? 'block' : 'allow'
}

/**
 * The tool result a blocked call returns: the approved wording, verbatim, in the
 * model-facing content.
 * @returns a failure result carrying {@link WRITE_LOCKED_MESSAGE}.
 */
export function writeLockResult(): ToolExecutionFailure {
  return {
    isError: true,
    error: { message: WRITE_LOCKED_MESSAGE },
    content: [{ type: 'text', text: WRITE_LOCKED_MESSAGE }],
  }
}

/** Where the lock reports its own failures. */
export interface LockLog {
  /**
   * Record one non-fatal lock problem.
   * @param message - what failed.
   */
  debug(message: string): void
}

/** What the lock needs from the plugin. */
export interface WriteLockOptions {
  /** Session state registry; only main sessions have entries. */
  readonly sessions: SessionStates
  /** Source of file facts, used to align a successful write. */
  readonly probe: FileProbe
  /** Whether the lock is switched on right now. */
  readonly enabled: () => boolean
  /** Whether writing tools auto-track their target. */
  readonly autoTrackWrite: () => boolean
  /** Log sink. */
  readonly log: LockLog
}

/**
 * Align tracking with a write that just succeeded.
 *
 * Without this, the model's own write would be re-discovered by the next scan as
 * a change, become unread, and lock the model out of the file it just wrote. The
 * alignment refreshes the snapshot, clears the unread mark, and leaves the
 * baseline alone (that only tracks what the rules matched).
 * @param probe - source of file facts.
 * @param state - the owning session's state.
 * @param rawPath - the tool argument as the model wrote it.
 * @param autoTrack - whether writing tools may add a new tracked path.
 * @param log - log sink.
 */
export async function alignAfterWrite(
  probe: FileProbe,
  state: SessionState,
  rawPath: string,
  autoTrack: boolean,
  log: LockLog,
): Promise<void> {
  const path = workspacePathOf(state.root, rawPath)
  if (path === undefined) return
  let observed
  try {
    observed = await probe.observe(state.root, path)
  } catch (error: unknown) {
    log.debug(`fs-watch: cannot align "${path}" after a write: ${String(error)}`)
    return
  }
  if (observed === null) return
  // With auto-tracking off, a write only refreshes a path that is already
  // tracked; it never adds one.
  if (autoTrack || state.tracked.has(path)) state.tracked.set(path, observed)
  state.unread.remove(path)
}

/**
 * Register the write lock.
 * @param ctx - plugin context; the listener is its effect.
 * @param options - state registry, switch, and log sink.
 * @returns the disposer that removes the listener.
 */
export function registerWriteLock(ctx: Context, options: WriteLockOptions): () => void {
  const off = ctx.on('tools/execute', async (exec, next): Promise<ToolExecutionResult> => {
    const paths = lockedPaths(exec.name, exec.arguments)
    if (paths.length === 0) return next()
    const agent = exec.agent
    // No agent, or a session without state (a subagent), is nothing to gate and
    // nothing to align.
    const state = agent === undefined ? undefined : options.sessions.get(String(agent.id))
    if (state !== undefined && options.enabled()) {
      try {
        for (const path of paths) {
          if (decideWriteLock(state, path) === 'block') return writeLockResult()
        }
      } catch (error: unknown) {
        // A lock failure must not take the call down with it.
        options.log.debug(`fs-watch: lock check failed for "${exec.name}": ${String(error)}`)
      }
    }

    const result = await next()
    if (state !== undefined && !result.isError) {
      for (const path of paths) {
        await alignAfterWrite(options.probe, state, path, options.autoTrackWrite(), options.log)
      }
    }
    return result
  })
  return () => { off() }
}
