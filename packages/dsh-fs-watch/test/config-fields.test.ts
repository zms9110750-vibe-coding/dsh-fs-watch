import { describe, expect, it } from 'vitest'
import {
  CONFIG_DEFAULTS,
  FIELD_GROUPS,
  INITIAL_RULE_NOTE,
  TRACK_LIMIT_MAX,
  TRACK_LIMIT_MIN,
  WRITE_FAILED_TEXT,
  LIMIT_POSITIONS,
  clampLimitOnBlur,
  clampPosition,
  limitFromPosition,
  positionFromLimit,
  readConfigValues,
  setOperation,
  writeErrorText,
} from '../src/client/config-fields'

describe('FIELD_GROUPS', () => {
  it('keeps the design order: tracking scope, notification and locking, storage', () => {
    expect(FIELD_GROUPS.map(group => group.title)).toEqual(['追踪范围', '通知与锁定', '存储'])
  })

  it('covers the nine fields exactly once', () => {
    const keys = FIELD_GROUPS.flatMap(group => group.fields.map(field => field.key)).sort()
    expect(keys).toEqual([
      'autoTrackRead', 'autoTrackWrite', 'initialRule', 'notifyChanges', 'persistState',
      'ruleMode', 'trackLimit', 'userRulePanel', 'writeLock',
    ])
  })

  it('keeps every description to one plain sentence', () => {
    for (const field of FIELD_GROUPS.flatMap(group => group.fields)) {
      if (field.description.length === 0) continue
      expect(field.description.endsWith('。')).toBe(true)
      expect(field.description.includes('**')).toBe(false)
      expect(field.description.split('。').filter(part => part.length > 0)).toHaveLength(1)
    }
  })

  it('pins the initial-rule note', () => {
    expect(INITIAL_RULE_NOTE).toBe('只影响新会话')
  })
})

describe('readConfigValues', () => {
  it('passes through a complete section', () => {
    expect(readConfigValues({
      autoTrackWrite: false,
      autoTrackRead: true,
      ruleMode: 'filter',
      initialRule: 'a\nb',
      userRulePanel: false,
      notifyChanges: false,
      writeLock: false,
      trackLimit: 2048,
      persistState: true,
    })).toEqual({
      autoTrackWrite: false,
      autoTrackRead: true,
      ruleMode: 'filter',
      initialRule: 'a\nb',
      userRulePanel: false,
      notifyChanges: false,
      writeLock: false,
      trackLimit: 2048,
      persistState: true,
    })
  })

  it('falls back to factory values before the first read', () => {
    expect(readConfigValues(undefined)).toEqual(CONFIG_DEFAULTS)
  })

  it('coerces malformed fields without inventing values', () => {
    const values = readConfigValues({
      autoTrackWrite: 'yes',
      ruleMode: 'nonsense',
      initialRule: 42,
      trackLimit: 3,
    })
    expect(values.autoTrackWrite).toBe(CONFIG_DEFAULTS.autoTrackWrite)
    expect(values.ruleMode).toBe('scan')
    expect(values.initialRule).toBe(CONFIG_DEFAULTS.initialRule)
    expect(values.trackLimit).toBe(TRACK_LIMIT_MIN)
  })

  it('clamps an out-of-range Host limit but keeps an in-range one', () => {
    expect(readConfigValues({ trackLimit: 99999 }).trackLimit).toBe(TRACK_LIMIT_MAX)
    expect(readConfigValues({ trackLimit: 1024 }).trackLimit).toBe(1024)
  })
})

describe('clampLimitOnBlur', () => {
  const current = 1024

  it('keeps an in-range value untouched', () => {
    expect(clampLimitOnBlur('2048', current)).toBe(2048)
    expect(clampLimitOnBlur(' 16 ', current)).toBe(16)
    expect(clampLimitOnBlur('4096', current)).toBe(4096)
  })

  it('clamps below the minimum and above the maximum', () => {
    expect(clampLimitOnBlur('4', current)).toBe(TRACK_LIMIT_MIN)
    expect(clampLimitOnBlur('999999', current)).toBe(TRACK_LIMIT_MAX)
    expect(clampLimitOnBlur('-20', current)).toBe(TRACK_LIMIT_MIN)
  })

  it('keeps the current value for an empty or unparsable entry', () => {
    expect(clampLimitOnBlur('', current)).toBe(current)
    expect(clampLimitOnBlur('   ', current)).toBe(current)
    expect(clampLimitOnBlur('abc', current)).toBe(current)
  })

  it('truncates a fractional entry instead of rejecting it', () => {
    expect(clampLimitOnBlur('1024.9', current)).toBe(1024)
  })
})

describe('logarithmic slider mapping', () => {
  it('puts the midpoint at the geometric mean of the bounds', () => {
    // √(16 × 4096) = 256: half the travel is half the exponent.
    expect(limitFromPosition(500)).toBe(256)
    expect(positionFromLimit(256)).toBe(500)
  })

  it('maps the ends exactly', () => {
    expect(limitFromPosition(0)).toBe(TRACK_LIMIT_MIN)
    expect(limitFromPosition(LIMIT_POSITIONS)).toBe(TRACK_LIMIT_MAX)
    expect(positionFromLimit(TRACK_LIMIT_MIN)).toBe(0)
    expect(positionFromLimit(TRACK_LIMIT_MAX)).toBe(LIMIT_POSITIONS)
  })

  it('round-trips every power of two on the scale', () => {
    for (const value of [16, 32, 64, 128, 256, 512, 1024, 2048, 4096]) {
      expect(limitFromPosition(positionFromLimit(value))).toBe(value)
    }
  })

  it('clamps positions outside the track', () => {
    expect(clampPosition(-5)).toBe(0)
    expect(clampPosition(LIMIT_POSITIONS + 5)).toBe(LIMIT_POSITIONS)
    expect(clampPosition(Number.NaN)).toBe(0)
  })

  it('clamps values outside the range when mapping back', () => {
    expect(positionFromLimit(1)).toBe(0)
    expect(positionFromLimit(99999)).toBe(LIMIT_POSITIONS)
  })
})

describe('setOperation', () => {
  it('builds the single-field write the page form takes', () => {
    expect(setOperation('trackLimit', 2048)).toEqual({ op: 'set', path: ['trackLimit'], value: 2048 })
    expect(setOperation('initialRule', 'a\nb')).toEqual({ op: 'set', path: ['initialRule'], value: 'a\nb' })
  })
})

describe('writeErrorText', () => {
  it('reports nothing when the Host accepted the write', () => {
    expect(writeErrorText(true)).toBeUndefined()
  })

  it('reports the row sentence when it refused', () => {
    expect(writeErrorText(false)).toBe(WRITE_FAILED_TEXT)
    expect(WRITE_FAILED_TEXT.startsWith('保存失败')).toBe(true)
  })
})
