/**
 * The tracking cap and its boundary arithmetic. The cap is read from a
 * volatile config field, so the raw value is untrusted: it may arrive as a
 * string from a hand-written patch, out of range, or fractional. Normalizing it
 * in one pure place keeps the scan loop's short-circuit and the UI-facing skill
 * body consistent.
 * @module dsh-fs-watch/shared/limit
 */

/** Smallest tracking cap the plugin accepts. */
export const TRACK_LIMIT_MIN = 16

/** Largest tracking cap the plugin accepts. */
export const TRACK_LIMIT_MAX = 4096

/** Factory cap, used whenever the configured value is unusable. */
export const TRACK_LIMIT_DEFAULT = 1024

/**
 * Normalize a configured cap.
 *
 * Out-of-range or non-integral values fall back to the factory default rather
 * than being clamped to the nearest bound: the number the error message reports
 * must be the number the user typed, so a bad value must be visibly replaced,
 * not silently rounded.
 * @param value - the raw configured value.
 * @returns an integer within {@link TRACK_LIMIT_MIN}..{@link TRACK_LIMIT_MAX}.
 */
export function clampTrackLimit(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value)) return TRACK_LIMIT_DEFAULT
  if (value < TRACK_LIMIT_MIN || value > TRACK_LIMIT_MAX) return TRACK_LIMIT_DEFAULT
  return value
}

/**
 * Whether adding one more path would cross the cap. The scan loop asks this
 * before every addition and stops on the first `true`, so the reported count is
 * the cap itself and never a full traversal total.
 * @param currentCount - paths already tracked.
 * @param cap - the normalized cap.
 * @returns whether one more addition exceeds the cap.
 */
export function wouldExceed(currentCount: number, cap: number): boolean {
  return currentCount + 1 > cap
}
