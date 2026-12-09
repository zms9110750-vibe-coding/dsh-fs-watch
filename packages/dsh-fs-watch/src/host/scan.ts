/**
 * The scan loop's core: one round of "what does the workspace hold now, and what
 * changed since the last round".
 *
 * It owns ordering, comparison, the cap short-circuit, and event collection —
 * nothing else. File facts come from a {@link FileProbe}, so neither of the two
 * candidate seams is baked in; injection, locking, muting, and persistence are
 * the caller's business.
 * @module dsh-fs-watch/host/scan
 */

import { createRuleMatcher } from '../shared/rule-matcher'
import { hashRuleText } from '../shared/rules'
import { decideAdd, dedupeEvents } from './state'
import type { MatchBaseline, PendingEvent } from './state'
import type { FileFact } from '../shared/summary'
import type { FileProbe, ObservedFile } from './probe'

/** Everything one round needs. */
export interface ScanInput {
  /** Absolute workspace root. */
  readonly root: string
  /** Rule text governing which files take part. */
  readonly ruleText: string
  /** Source of file facts. */
  readonly probe: FileProbe
  /** Currently tracked files, keyed by workspace-relative POSIX path. */
  readonly tracked: Map<string, ObservedFile>
  /** Previous round's matched set, used to decide what is genuinely new. */
  readonly baseline: MatchBaseline
  /** Normalized tracking cap. */
  readonly cap: number
}

/** What one round produced. */
export interface ScanResult {
  /** Events found this round, deduped, in first-appearance order. */
  readonly events: PendingEvent[]
  /** Whether an addition crossed the cap; the caller must run the mute flow. */
  readonly overflow: boolean
  /** The tracked map after this round. */
  readonly trackedAfter: Map<string, ObservedFile>
}

/** The reportable facts of one observation. */
function factOf(file: ObservedFile): FileFact {
  return { size: file.size, mtimeMs: file.mtimeMs }
}
/** Code-point ordering, identical on every machine. */
function compareCodePoints(left: string, right: string): number {
  if (left < right) return -1
  if (left > right) return 1
  return 0
}

/**
 * Run one scan round.
 *
 * Order matters and is fixed here: match → fingerprint → compare → rewrite the
 * baseline → observe every candidate → stop on the first addition the cap cannot
 * hold. The baseline is rewritten before observation on purpose: a crash after
 * this point may cost one round of "new file" reporting, never a duplicate storm.
 * @param input - one round's inputs.
 * @returns the events, the overflow flag, and the tracked map to adopt.
 */
export async function runScan(input: ScanInput): Promise<ScanResult> {
  const matcher = createRuleMatcher(input.ruleText)
  const listed = new Set<string>()
  for await (const path of input.probe.listFiles(input.root)) {
    if (matcher.matches(path)) listed.add(path)
  }
  const current = [...listed].sort(compareCodePoints)

  const ruleHash = hashRuleText(input.ruleText)
  // Capture comparability before the baseline is rewritten.
  const comparing = input.baseline.shouldCompare(ruleHash)
  const addedPaths = comparing ? new Set(input.baseline.diffAdded(current)) : new Set<string>()
  if (comparing) {
    // Same rules: only the hit set moves; the fingerprint stays.
    input.baseline.update(current)
  } else {
    // First round, or the rules changed: rebuild silently by adopting this
    // round as the baseline, fingerprint included. Without the fingerprint the
    // next round would rebuild forever and never report anything.
    input.baseline.reset(current, ruleHash)
  }

  const trackedAfter = new Map(input.tracked)
  const events: PendingEvent[] = []
  const candidates = [...new Set([...current, ...input.tracked.keys()])].sort(compareCodePoints)

  for (const path of candidates) {
    const observed = await input.probe.observe(input.root, path)
    const previous = input.tracked.get(path)

    if (observed === null) {
      // Gone: only a tracked path reports a removal; a path that merely appeared
      // in the listing and vanished before observation says nothing.
      if (previous !== undefined) {
        events.push({ kind: 'removed', path, origin: 'scan', before: factOf(previous), after: null })
        trackedAfter.delete(path)
      }
      continue
    }

    if (previous !== undefined) {
      trackedAfter.set(path, observed)
      if (previous.fingerprint !== observed.fingerprint) {
        events.push({
          kind: 'changed',
          path,
          origin: 'scan',
          before: factOf(previous),
          after: factOf(observed),
        })
      }
      continue
    }

    // Not tracked yet. While comparing, only a path the baseline did not hold is
    // a discovery; during a silent rebuild every matched path is adopted without
    // reporting, which is what keeps a first round or a rule edit from flooding
    // the conversation.
    if (comparing && !addedPaths.has(path)) continue
    if (decideAdd(trackedAfter.size, false, input.cap) === 'overflow') {
      return { events: dedupeEvents(events), overflow: true, trackedAfter }
    }
    trackedAfter.set(path, observed)
    if (comparing) events.push({ kind: 'added', path, origin: 'scan', before: null, after: factOf(observed) })
  }

  return { events: dedupeEvents(events), overflow: false, trackedAfter }
}
