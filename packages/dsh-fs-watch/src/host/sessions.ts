/**
 * One state record per main session, and the registry that keeps them.
 *
 * Everything the scan owns lives here: the tracked map, the unread set, the
 * previous round's match baseline, and the workspace root. Subagents are skipped
 * on purpose — the design gives every session its own state and explicitly keeps
 * children out of it, and a child's workspace is its parent's.
 *
 * Depth comes from the official helper when an Agent is available: it reads the
 * persisted session header (authoritative on resume) and lets live
 * `AgentOptions.subagentDepth` deepen it. A bare session carries the header value
 * only. When depth cannot be read at all the session is treated as top-level,
 * which matches the design's "拿不到就按主会话处理".
 * @module dsh-fs-watch/host/sessions
 */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type { Session } from '@deepseek-ai/dsh-session'
import { delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import { UnreadSet } from './state'
import type { PendingEvent } from './state'
import { MatchBaseline } from './state'
import type { ObservedFile } from './probe'

/** One round's findings waiting to be reported to the model. */
export interface PendingNotice {
  /** Events collected by the last round, in reporting order. */
  events: PendingEvent[]
  /** Modification times keyed by relative path; `removed` paths carry none. */
  mtimes: Map<string, number | undefined>
}

/** Everything one main session's scan owns. */
export interface SessionState {
  /** Tracked files, keyed by workspace-relative POSIX path. */
  readonly tracked: Map<string, ObservedFile>
  /** Paths owing a read; the write lock's only input. */
  readonly unread: UnreadSet
  /** Previous round's matched set with the rules it was produced under. */
  readonly baseline: MatchBaseline
  /** Absolute workspace root of the owning session. */
  readonly root: string
  /**
   * Findings of the last round, reported by the next model request and then
   * cleared. Kept here rather than injected when the scan runs, so the model
   * reads them before it answers instead of after.
   */
  pending: PendingNotice
  /** One-shot notice that outranks {@link pending}; `null` when there is none. */
  notice: string | null
}

/** Where the registry reports skipped sessions. */
export interface SessionLog {
  /**
   * Record one skipped session.
   * @param message - which session was skipped and why.
   */
  debug(message: string): void
}

/** Creates one empty state for a session. */
function emptyState(root: string): SessionState {
  return {
    tracked: new Map(),
    unread: new UnreadSet(),
    baseline: new MatchBaseline(),
    root,
    pending: { events: [], mtimes: new Map() },
    notice: null,
  }
}

/** State a newly created session adopts from storage. */
export interface RestoredSessionState {
  /** Previously tracked files. */
  readonly tracked: ReadonlyMap<string, ObservedFile>
  /** Previously unread paths. */
  readonly unread: ReadonlySet<string>
}

/** Per-session state registry. */
export class SessionStates {
  private readonly states = new Map<string, SessionState>()
  private readonly log: SessionLog
  private readonly restore: ((sessionId: string) => RestoredSessionState | undefined) | undefined

  /**
   * @param log - receives one line per skipped session; defaults to silence.
   * @param restore - optional reader of previously stored state, consulted once
   *   when a session's state is created.
   */
  constructor(
    log: SessionLog = { debug: () => {} },
    restore?: (sessionId: string) => RestoredSessionState | undefined,
  ) {
    this.log = log
    this.restore = restore
  }

  /**
   * Resolve (creating on first use) the state for one Agent's session.
   * @param agent - the agent whose turn is being scanned.
   * @returns the session's state, or `undefined` for a subagent or a session without a workspace root.
   */
  ensure(agent: Agent): SessionState | undefined {
    return this.ensureFor(agent.session, () => {
      try {
        return delegationDepthOf(agent)
      } catch (error: unknown) {
        this.log.debug(`fs-watch: cannot read delegation depth for "${agent.id}": ${String(error)}`)
        return 0
      }
    })
  }

  /**
   * Resolve the state for a bare session, reading depth from its header.
   * @param session - the session to resolve.
   * @returns the session's state, or `undefined` for a subagent or a session without a workspace root.
   */
  ensureForSession(session: Session): SessionState | undefined {
    return this.ensureFor(session, () => session.header.delegationDepth ?? 0)
  }

  /**
   * Read one existing state.
   * @param sessionId - session id.
   * @returns the state when the session was registered.
   */
  get(sessionId: string): SessionState | undefined {
    return this.states.get(sessionId)
  }

  /**
   * Forget one session.
   * @param sessionId - session id.
   * @returns whether it was registered.
   */
  delete(sessionId: string): boolean {
    return this.states.delete(sessionId)
  }

  /** Number of registered sessions. */
  get size(): number {
    return this.states.size
  }

  /** Drop every session's state. */
  dispose(): void {
    this.states.clear()
  }

  private ensureFor(session: Session, depth: () => number): SessionState | undefined {
    const id = String(session.id)
    const existing = this.states.get(id)
    if (existing !== undefined) return existing
    if (depth() > 0) {
      this.log.debug(`fs-watch: skipping subagent session "${id}"`)
      return undefined
    }
    const root = session.header.cwd
    if (root === undefined || root.length === 0) {
      this.log.debug(`fs-watch: skipping session "${id}" without a workspace root`)
      return undefined
    }
    const state = emptyState(root)
    // Restore once, at creation: later rounds own the state and would overwrite
    // anything a second read brought back.
    const restored = this.restore?.(id)
    if (restored !== undefined) {
      for (const [path, observation] of restored.tracked) state.tracked.set(path, observation)
      for (const path of restored.unread) state.unread.add(path)
    }
    this.states.set(id, state)
    return state
  }
}
