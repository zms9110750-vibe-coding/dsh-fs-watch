/**
 * The `fsWatch` service other plugins use to reach this session's tracked and
 * unread paths.
 *
 * The shape mirrors the published service design: one tracked map, one unread
 * set, one explicit "report added" action, and one tool-declaration table with
 * three kinds. Every method exists so downstream plugins can be written against
 * it, but nothing is wired yet — the bodies throw, and the tracked value shape
 * is still `unknown` because `ctx.fs` reports no modification time.
 * @module dsh-fs-watch/host/service
 */

/** The three tool-declaration kinds. */
export type ToolDeclarationKind = 'track' | 'untrack' | 'unlock'

/**
 * Tracked-path access.
 *
 * The value type stays `unknown`: what a tracked path stores depends on the
 * unresolved question of where `size`/`mtime` come from, and consumers must not
 * build against a shape that is not decided.
 */
export interface TrackedPaths {
  /**
   * Silently record a path. Declaring "I am watching this" is not an
   * announcement: it never notifies the model.
   * @param absolutePath - path identical to the map's keys.
   * @param value - stored record.
   */
  set(absolutePath: string, value: unknown): void
  /**
   * Stop tracking one path.
   * @param absolutePath - path to drop.
   * @returns whether it was tracked.
   */
  remove(absolutePath: string): boolean
  /**
   * Whether one path is tracked.
   * @param absolutePath - path to test.
   * @returns whether it is tracked.
   */
  has(absolutePath: string): boolean
  /**
   * Read one tracked record.
   * @param absolutePath - path to read.
   * @returns the record, or undefined.
   */
  get(absolutePath: string): unknown
  /**
   * Snapshot of every tracked path.
   * @returns the keys at call time.
   */
  keys(): IterableIterator<string>
}

/** Unread-path access; the only input to the write lock. */
export interface UnreadPaths {
  /**
   * Mark one path as owing a read.
   * @param absolutePath - path to mark.
   */
  add(absolutePath: string): void
  /**
   * Clear one path's unread mark.
   * @param absolutePath - path to clear.
   * @returns whether it was marked.
   */
  remove(absolutePath: string): boolean
  /**
   * Whether one path is unread.
   * @param absolutePath - path to test.
   * @returns whether it is unread.
   */
  has(absolutePath: string): boolean
  /**
   * Snapshot of every unread path.
   * @returns the paths at call time.
   */
  list(): IterableIterator<string>
}

/** Tool declarations contributed by other plugins. */
export interface ToolDeclarations {
  /**
   * Declare one tool under one kind.
   * @param kind - which list the tool belongs to.
   * @param toolName - the tool's registered name.
   */
  add(kind: ToolDeclarationKind, toolName: string): void
  /**
   * Withdraw one declaration.
   * @param kind - which list to edit.
   * @param toolName - declared tool name.
   * @returns whether it was declared.
   */
  remove(kind: ToolDeclarationKind, toolName: string): boolean
  /**
   * Whether a tool is declared under one kind.
   * @param kind - which list to test.
   * @param toolName - declared tool name.
   * @returns whether it is declared.
   */
  has(kind: ToolDeclarationKind, toolName: string): boolean
  /**
   * Snapshot of one kind's declarations.
   * @param kind - which list to read.
   * @returns the tool names at call time.
   */
  list(kind: ToolDeclarationKind): IterableIterator<string>
}

/** The service other plugins obtain as `ctx.fsWatch`. */
export interface FsWatchService {
  /** The session's tracked paths. */
  readonly tracked: TrackedPaths
  /** The session's unread paths. */
  readonly unread: UnreadPaths
  /** Tool declarations other plugins contributed. */
  readonly tools: ToolDeclarations
  /**
   * Announce a path as newly appeared: stat it, record it, and — when change
   * notification is on — inject a "new file" notice.
   * @param absolutePath - the path that appeared.
   */
  reportAdded(absolutePath: string): Promise<void>
}

/** Every service method until the wiring lands. */
const NOT_IMPLEMENTED = 'dsh-fs-watch: service not implemented yet'

/**
 * Create the service value. Every method throws until the collection, scan, and
 * lock work is connected; keeping the shape real lets other plugins compile and
 * lets a later change stay inside this module.
 * @returns the service singleton.
 */
export function createFsWatchService(): FsWatchService {
  const tracked: TrackedPaths = {
    set() { throw new Error(NOT_IMPLEMENTED) },
    remove() { throw new Error(NOT_IMPLEMENTED) },
    has() { throw new Error(NOT_IMPLEMENTED) },
    get() { throw new Error(NOT_IMPLEMENTED) },
    keys() { throw new Error(NOT_IMPLEMENTED) },
  }
  const unread: UnreadPaths = {
    add() { throw new Error(NOT_IMPLEMENTED) },
    remove() { throw new Error(NOT_IMPLEMENTED) },
    has() { throw new Error(NOT_IMPLEMENTED) },
    list() { throw new Error(NOT_IMPLEMENTED) },
  }
  const tools: ToolDeclarations = {
    add() { throw new Error(NOT_IMPLEMENTED) },
    remove() { throw new Error(NOT_IMPLEMENTED) },
    has() { throw new Error(NOT_IMPLEMENTED) },
    list() { throw new Error(NOT_IMPLEMENTED) },
  }
  return {
    tracked,
    unread,
    tools,
    reportAdded() { return Promise.reject(new Error(NOT_IMPLEMENTED)) },
  }
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    /** This plugin's cross-plugin service. */
    fsWatch: FsWatchService
  }
}
