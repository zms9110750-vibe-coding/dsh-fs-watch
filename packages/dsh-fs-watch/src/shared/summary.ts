/**
 * Rendering of detected changes into the text that gets injected.
 *
 * Pure by design: no host API, no clock, no filesystem. The caller passes the
 * events and the workspace root, and gets back lines it can join. Everything
 * that decides *what* changed lives elsewhere; this module only decides how the
 * change set is worded, which is the part that has to stay stable and testable.
 *
 * Above five events the report collapses to folders. A single build or format
 * run can touch hundreds of files; listing them one per line would bury the
 * conversation in noise the model already expects.
 * @module dsh-fs-watch/shared/summary
 */

import { dirname, resolve } from 'node:path'
import { workspaceRelative } from './rules'

/** The three kinds of change the plugin reports. */
export type ChangeKind = 'added' | 'removed' | 'changed'

/** One side of a change: size and modification time of one version of the file. */
export interface FileFact {
  /** Byte size. */
  readonly size: number
  /** Modification time in epoch milliseconds. */
  readonly mtimeMs: number
}

/** One detected change, with both sides so the report can show what moved. */
export interface ChangeEvent {
  /** Which kind of change this is. */
  readonly kind: ChangeKind
  /** Absolute path of the file. */
  readonly path: string
  /** The version before the change; `null` for an addition. */
  readonly before: FileFact | null
  /** The version after the change; `null` for a removal. */
  readonly after: FileFact | null
}

/** Inputs that are not the events themselves. */
export interface SummaryOptions {
  /** Workspace root, used to render paths and folders relative to it. */
  readonly workspaceRoot: string
  /** Reference instant for time formatting, epoch milliseconds. */
  readonly now: number
}

/** Word used for each kind in the rendered text. */
const KIND_LABELS: Record<ChangeKind, string> = {
  added: '新增',
  removed: '移除',
  changed: '更改',
}

/** Highest event count that is still listed one per line. */
export const FOLDER_SUMMARY_THRESHOLD = 5

/** Highest number of folders listed in the collapsed form. */
export const FOLDER_SUMMARY_LIMIT = 5

/** Zero-pad one date component. */
function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value)
}

/**
 * Format one side's timestamp, at the precision the distance from now needs.
 *
 * Injection almost always carries minute-fresh events and the model already knows
 * the current time from its own context, so a same-day event shows only the clock;
 * an older one needs the date, and a different year needs the year.
 * @param ms - the event's epoch milliseconds.
 * @param now - the reference instant, epoch milliseconds.
 * @returns `HH:mm:ss` today, `MM-DD HH:mm` this year, `YYYY-MM-DD HH:mm` otherwise.
 */
export function formatChangeTime(ms: number, now: number): string {
  const date = new Date(ms)
  const reference = new Date(now)
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  if (date.getFullYear() !== reference.getFullYear()) {
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`
  }
  if (date.getMonth() !== reference.getMonth() || date.getDate() !== reference.getDate()) {
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${clock}`
  }
  return `${clock}:${pad(date.getSeconds())}`
}

/** Code-point ordering, so folder order is identical on every machine. */
function compareCodePoints(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * Path as the report shows it: workspace-relative inside the workspace,
 * absolute outside it.
 * @param workspaceRoot - the session's workspace root.
 * @param path - absolute event path.
 * @returns the display path.
 */
function displayPath(workspaceRoot: string, path: string): string {
  const relative = workspaceRelative(workspaceRoot, path)
  return relative === undefined ? resolve(path) : relative
}

/**
 * Folder an event belongs to, for the collapsed report.
 *
 * Inside the workspace it is the relative parent directory in POSIX form, or
 * `.` for a file directly under the root. Outside the workspace it is the
 * absolute parent directory in native form, matching how the absolute path
 * itself is displayed.
 * @param workspaceRoot - the session's workspace root.
 * @param path - absolute event path.
 * @returns the folder label.
 */
function folderOf(workspaceRoot: string, path: string): string {
  const relative = workspaceRelative(workspaceRoot, path)
  if (relative === undefined) return dirname(resolve(path))
  const separator = relative.lastIndexOf('/')
  return separator < 0 ? '.' : relative.slice(0, separator)
}

/** One side's size, or the word for a side that does not exist. */
function sizeSide(fact: FileFact | null, missing: string): string {
  return fact === null ? missing : `${fact.size}B`
}

/** One side's time, or the word for a side that does not exist. */
function timeSide(fact: FileFact | null, missing: string, now: number): string {
  return fact === null ? missing : formatChangeTime(fact.mtimeMs, now)
}

/**
 * One event as a single line: `词 路径  旧->新  旧->新`.
 *
 * The columns are joined with two spaces; each cell is one comparison, so an
 * addition reads `新增->31B` and a removal reads `21B->移除`.
 * @param event - the change to render.
 * @param workspaceRoot - session workspace root.
 * @param now - reference instant for time formatting.
 * @returns the line.
 */
function formatEventLine(event: ChangeEvent, workspaceRoot: string, now: number): string {
  const sizes = `${sizeSide(event.before, '新增')}->${sizeSide(event.after, '移除')}`
  const times = `${timeSide(event.before, '新增', now)}->${timeSide(event.after, '移除', now)}`
  return [`${KIND_LABELS[event.kind]} ${displayPath(workspaceRoot, event.path)}`, sizes, times].join('  ')
}

/** Per-folder kind counts. */
interface FolderTally {
  added: number
  removed: number
  changed: number
  total: number
}

/** `N 新增，M 更改。` for one folder, omitting zero kinds. */
function tallyText(tally: FolderTally): string {
  const parts: string[] = []
  if (tally.added > 0) parts.push(`${tally.added} 新增`)
  if (tally.removed > 0) parts.push(`${tally.removed} 移除`)
  if (tally.changed > 0) parts.push(`${tally.changed} 更改`)
  return `${parts.join('，')}。`
}

/**
 * Collapse a change set into a first line of totals plus one line per folder.
 * @param events - the change set; at least one entry.
 * @param workspaceRoot - the session's workspace root.
 * @returns the report lines.
 */
function summarizeByFolder(events: readonly ChangeEvent[], workspaceRoot: string): string[] {
  const totals: FolderTally = { added: 0, removed: 0, changed: 0, total: events.length }
  const folders = new Map<string, FolderTally>()
  for (const event of events) {
    totals[event.kind] += 1
    const folder = folderOf(workspaceRoot, event.path)
    let tally = folders.get(folder)
    if (tally === undefined) {
      tally = { added: 0, removed: 0, changed: 0, total: 0 }
      folders.set(folder, tally)
    }
    tally[event.kind] += 1
    tally.total += 1
  }
  const ordered = [...folders.entries()].sort(([leftName, left], [rightName, right]) =>
    right.total - left.total || compareCodePoints(leftName, rightName))
  const lines = [
    `监听变化过多。${totals.added} 新增，${totals.removed} 移除，${totals.changed} 更改。`,
    '',
  ]
  for (const [folder, tally] of ordered.slice(0, FOLDER_SUMMARY_LIMIT)) {
    lines.push(`${folder} 有 ${tallyText(tally)}`)
  }
  const remaining = ordered.length - FOLDER_SUMMARY_LIMIT
  if (remaining > 0) lines.push(`除此之外还涉及 ${remaining} 个文件夹。`)
  return lines
}

/**
 * Render one change set for injection.
 *
 * Up to {@link FOLDER_SUMMARY_THRESHOLD} events are listed one per line; above
 * it the report collapses to at most {@link FOLDER_SUMMARY_LIMIT} folders.
 * @param events - the change set, in detection order.
 * @param options - workspace root used to render paths.
 * @returns the report lines; empty when nothing changed.
 */
export function summarizeChanges(events: readonly ChangeEvent[], options: SummaryOptions): string[] {
  if (events.length === 0) return []
  if (events.length <= FOLDER_SUMMARY_THRESHOLD) {
    return events.map(event => formatEventLine(event, options.workspaceRoot, options.now))
  }
  return summarizeByFolder(events, options.workspaceRoot)
}
