/**
 * Optional on-disk state for tracking state, on the plugin's own SQLite file.
 *
 * The storage hub is deliberately not used: routing a domain through
 * `dsh-storage-domain` would make the deployment's backend choice this plugin's
 * problem, and the plugin only needs three flat tables. `node:sqlite` is a Node
 * built-in, so the file is the whole dependency — the same shape installed
 * third-party mods use when they keep their own state.
 *
 * Everything is synchronous (`DatabaseSync`), which is what lets the caller
 * restore a session inside the synchronous state-registration path and save a
 * round in one transaction.
 *
 * Degradation is one-way: an open, restore, or write failure disables
 * persistence for the rest of the process, reports one sentence to the agent
 * through {@link Persistence.takeFailure}, and leaves the database file on disk.
 * @module dsh-fs-watch/host/store
 */

import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { watchDbPath } from './paths'
import type { ObservedFile } from './probe'

/** One session's persisted state. */
export interface StoredState {
  /** Restored tracked map. */
  readonly tracked: Map<string, ObservedFile>
  /** Restored unread paths. */
  readonly unread: ReadonlySet<string>
  /** Rule fingerprint recorded with the state, when one was stored. */
  readonly ruleHash: string | undefined
}

/** The sentence injected once when persistence switches itself off. */
export const PERSIST_FAILED_MESSAGE = '文件监听的状态持久化已自动关闭：本地数据库不可用，本会话之后只在内存里保存追踪状态。'

/** State one session can be saved from. */
export interface SavableState {
  readonly tracked: ReadonlyMap<string, ObservedFile>
  readonly unread: { list(): string[] }
  readonly baseline: { readonly ruleHash: string | undefined }
}

/** DDL for the three tables. */
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS tracked (
     session_id TEXT NOT NULL,
     path TEXT NOT NULL,
     size INTEGER,
     mtime INTEGER,
     PRIMARY KEY (session_id, path))`,
  `CREATE TABLE IF NOT EXISTS unread (
     session_id TEXT NOT NULL,
     path TEXT NOT NULL,
     PRIMARY KEY (session_id, path))`,
  `CREATE TABLE IF NOT EXISTS meta (
     session_id TEXT PRIMARY KEY,
     rule_hash TEXT)`,
]

/**
 * Saving a round: `INSERT OR REPLACE` every current row, then delete the rows
 * that disappeared, all inside one transaction.
 *
 * Why this over "delete the session's rows, then insert": the diff is computed
 * from a single `SELECT path` per table (at most `cap` rows), so the delete
 * statement hits only the paths that actually vanished. It keeps the write
 * volume proportional to the change and never leaves the partition half-written.
 */
export class WatchStore {
  private readonly db: DatabaseSync

  /**
   * @param file - database file path; parents are created on open.
   */
  constructor(file: string = watchDbPath()) {
    mkdirSync(dirname(file), { recursive: true })
    this.db = new DatabaseSync(file)
    this.db.exec('PRAGMA journal_mode = wal')
    for (const statement of SCHEMA) this.db.exec(statement)
  }

  /**
   * Read one session's stored state.
   * @param sessionId - session id.
   * @returns the state; empty collections when nothing was stored.
   */
  load(sessionId: string): StoredState {
    const tracked = new Map<string, ObservedFile>()
    for (const row of this.db.prepare('SELECT path, size, mtime FROM tracked WHERE session_id = ?').all(sessionId)) {
      const path = String(row['path'])
      const size = row['size'] === null ? undefined : Number(row['size'])
      const mtimeMs = row['mtime'] === null ? undefined : Number(row['mtime'])
      // A row written without both facts cannot drive a notice; skip it rather
      // than invent values. Only the node probe writes here, and its fingerprint
      // is exactly `mtimeMs:size`, so it is rebuilt on load.
      if (size === undefined || mtimeMs === undefined) continue
      tracked.set(path, { fingerprint: `${mtimeMs}:${size}`, size, mtimeMs })
    }
    const unread = new Set<string>()
    for (const row of this.db.prepare('SELECT path FROM unread WHERE session_id = ?').all(sessionId)) {
      unread.add(String(row['path']))
    }
    const meta = this.db.prepare('SELECT rule_hash FROM meta WHERE session_id = ?').get(sessionId)
    const hash = meta === undefined ? null : meta['rule_hash']
    return { tracked, unread, ruleHash: hash === null || hash === undefined ? undefined : String(hash) }
  }

  /**
   * Replace one session's stored state in a single transaction.
   * @param sessionId - session id.
   * @param state - the session's current state.
   */
  save(sessionId: string, state: SavableState): void {
    const insertTracked = this.db.prepare('INSERT OR REPLACE INTO tracked (session_id, path, size, mtime) VALUES (?, ?, ?, ?)')
    const insertUnread = this.db.prepare('INSERT OR REPLACE INTO unread (session_id, path) VALUES (?, ?)')
    const deleteTracked = this.db.prepare('DELETE FROM tracked WHERE session_id = ? AND path = ?')
    const deleteUnread = this.db.prepare('DELETE FROM unread WHERE session_id = ? AND path = ?')
    const selectTracked = this.db.prepare('SELECT path FROM tracked WHERE session_id = ?')
    const selectUnread = this.db.prepare('SELECT path FROM unread WHERE session_id = ?')
    const upsertMeta = this.db.prepare('INSERT OR REPLACE INTO meta (session_id, rule_hash) VALUES (?, ?)')

    const unread = new Set(state.unread.list())
    this.db.exec('BEGIN')
    try {
      for (const [path, observation] of state.tracked) {
        insertTracked.run(sessionId, path, observation.size, observation.mtimeMs)
      }
      for (const path of unread) insertUnread.run(sessionId, path)
      for (const row of selectTracked.all(sessionId)) {
        const path = String(row['path'])
        if (!state.tracked.has(path)) deleteTracked.run(sessionId, path)
      }
      for (const row of selectUnread.all(sessionId)) {
        const path = String(row['path'])
        if (!unread.has(path)) deleteUnread.run(sessionId, path)
      }
      upsertMeta.run(sessionId, state.baseline.ruleHash ?? null)
      this.db.exec('COMMIT')
    } catch (error: unknown) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }

  /** Release the database handle. The file stays on disk. */
  close(): void {
    this.db.close()
  }
}

/** Where persistence reports its own failures. */
export interface PersistenceLog {
  /**
   * Record one non-fatal persistence failure.
   * @param message - what failed.
   */
  debug(message: string): void
}

/** What persistence needs from the plugin. */
export interface PersistenceOptions {
  /** Whether the user's switch is on right now. */
  readonly enabled: () => boolean
  /** Database file path; defaults to the plugin data directory. */
  readonly file?: string
  /** Log sink. */
  readonly log: PersistenceLog
}

/**
 * The runtime around {@link WatchStore}: opens on first use, degrades once, and
 * reports a single sentence for the agent when it does.
 */
export class Persistence {
  private store: WatchStore | undefined
  private broken = false
  private pendingFailure: string | undefined

  /**
   * @param options - switch reader, file path, and log sink.
   */
  constructor(private readonly options: PersistenceOptions) {}

  /** Whether persistence is usable right now. */
  get active(): boolean {
    return !this.broken && this.options.enabled()
  }

  /**
   * Read one session's stored state, if persistence is usable.
   * @param sessionId - session id.
   * @returns the stored state, or `undefined` when off or unreadable.
   */
  restore(sessionId: string): StoredState | undefined {
    if (!this.active) return undefined
    try {
      return this.open().load(sessionId)
    } catch (error: unknown) {
      this.breakWith(`restore failed: ${String(error)}`)
      return undefined
    }
  }

  /**
   * Write one session's state, if persistence is usable.
   * @param sessionId - session id.
   * @param state - the session's current state.
   */
  save(sessionId: string, state: SavableState): void {
    if (!this.active) return
    try {
      this.open().save(sessionId, state)
    } catch (error: unknown) {
      this.breakWith(`save failed: ${String(error)}`)
    }
  }

  /**
   * Take the one sentence describing why persistence switched off.
   * @returns the sentence once, then `undefined`.
   */
  takeFailure(): string | undefined {
    const message = this.pendingFailure
    this.pendingFailure = undefined
    return message
  }

  /** Release the database handle. The file stays on disk. */
  close(): void {
    try {
      this.store?.close()
    } catch (error: unknown) {
      this.options.log.debug(`fs-watch: closing the state database failed: ${String(error)}`)
    }
    this.store = undefined
  }

  private open(): WatchStore {
    this.store ??= new WatchStore(this.options.file ?? watchDbPath())
    return this.store
  }

  private breakWith(reason: string): void {
    if (this.broken) return
    this.broken = true
    this.pendingFailure = PERSIST_FAILED_MESSAGE
    this.options.log.debug(`fs-watch: persistence disabled: ${reason}`)
    this.close()
  }
}
