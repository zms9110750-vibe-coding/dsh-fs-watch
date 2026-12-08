import { describe, expect, it } from 'vitest'
import {
  TRACK_LIMIT_DEFAULT,
  TRACK_LIMIT_MAX,
  TRACK_LIMIT_MIN,
  clampTrackLimit,
  wouldExceed,
} from '../src/shared/limit'

describe('clampTrackLimit', () => {
  it('keeps an integral value inside the accepted range', () => {
    expect(clampTrackLimit(TRACK_LIMIT_MIN)).toBe(TRACK_LIMIT_MIN)
    expect(clampTrackLimit(TRACK_LIMIT_MAX)).toBe(TRACK_LIMIT_MAX)
    expect(clampTrackLimit(1024)).toBe(1024)
  })

  it('falls back to the factory value outside the range, not to a bound', () => {
    expect(clampTrackLimit(TRACK_LIMIT_MIN - 1)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(TRACK_LIMIT_MAX + 1)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(0)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(-8)).toBe(TRACK_LIMIT_DEFAULT)
  })

  it('falls back for values that are not integers', () => {
    expect(clampTrackLimit(1024.5)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(Number.NaN)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(Number.POSITIVE_INFINITY)).toBe(TRACK_LIMIT_DEFAULT)
  })

  it('falls back for values that are not numbers', () => {
    expect(clampTrackLimit('2048')).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(undefined)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit(null)).toBe(TRACK_LIMIT_DEFAULT)
    expect(clampTrackLimit({ value: 2048 })).toBe(TRACK_LIMIT_DEFAULT)
  })
})

describe('wouldExceed', () => {
  it('allows filling the cap exactly', () => {
    expect(wouldExceed(15, 16)).toBe(false)
    expect(wouldExceed(16, 16)).toBe(true)
  })

  it('stops on the first addition past the cap', () => {
    expect(wouldExceed(0, 1)).toBe(false)
    expect(wouldExceed(1, 1)).toBe(true)
    expect(wouldExceed(1023, 1024)).toBe(false)
    expect(wouldExceed(1024, 1024)).toBe(true)
  })
})
