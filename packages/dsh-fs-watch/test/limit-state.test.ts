import { describe, expect, it } from 'vitest'
import {
  clampLimitValue,
  initialLimitState,
  limitReducer,
} from '../src/client/limit-state'
import type { LimitEvent, LimitState, LimitTransition } from '../src/client/limit-state'
import { positionFromLimit } from '../src/client/config-fields'

/** Apply one event to a state. */
function step(state: LimitState, event: LimitEvent): LimitTransition {
  return limitReducer(state, event)
}

/** Apply a sequence, returning the final state and every commit raised. */
function run(start: LimitState, events: readonly LimitEvent[]): {
  state: LimitState
  commits: Array<{ next: number; prev: number; from: string }>
} {
  let state = start
  const commits: Array<{ next: number; prev: number; from: string }> = []
  for (const event of events) {
    const transition = step(state, event)
    state = transition.state
    if (transition.commit !== undefined) commits.push(transition.commit)
  }
  return { state, commits }
}

describe('limit state: a number edit survives the snapshot that arrives mid-write', () => {
  const start = initialLimitState(28)

  it('keeps 30 while the write is in flight even though the Host reports 28', () => {
    const { state, commits } = run(start, [
      { type: 'numberInput', raw: '30' },
      { type: 'numberCommit' },
    ])
    expect(commits).toEqual([{ next: 30, prev: 28, from: 'number' }])
    expect(state.pending).toBe(true)
    expect(state.value).toBe(30)

    // The Host snapshot still carries the old value; it must not move the field.
    const afterSnapshot = step(state, { type: 'remoteSnapshot', value: 28 })
    expect(afterSnapshot.state.value).toBe(30)
    expect(afterSnapshot.state.pending).toBe(true)
    expect(afterSnapshot.commit).toBeUndefined()
  })

  it('settles on 30 and derives the position from it once accepted', () => {
    const { state: inFlight } = run(start, [
      { type: 'numberInput', raw: '30' },
      { type: 'numberCommit' },
    ])
    const { state } = run(inFlight, [{ type: 'commitSuccess' }])
    expect(state.value).toBe(30)
    expect(state.committed).toBe(30)
    expect(state.pending).toBe(false)
    expect(state.source).toBeNull()
    expect(state.position).toBe(positionFromLimit(30))
  })

  it('rolls back to 28 and reports the failure when refused', () => {
    const { state: inFlight } = run(start, [
      { type: 'numberInput', raw: '30' },
      { type: 'numberCommit' },
    ])
    const { state } = run(inFlight, [{ type: 'commitRejected', error: '保存失败' }])
    expect(state.value).toBe(28)
    expect(state.committed).toBe(28)
    expect(state.error).toBe('保存失败')
    expect(state.pending).toBe(false)
    expect(state.position).toBe(positionFromLimit(28))
  })
})

describe('limit state: the slider never feeds a position back into a value', () => {
  it('writes the value the drag produced, not one derived from the position', () => {
    const start = initialLimitState(1024)
    const top = positionFromLimit(4096)
    const { state, commits } = run(start, [
      { type: 'sliderInput', position: top },
      { type: 'sliderCommit' },
    ])
    expect(commits).toHaveLength(1)
    expect(commits[0]?.next).toBe(4096)
    expect(commits[0]?.from).toBe('slider')
    expect(state.value).toBe(4096)
  })

  it('adopts a Host value that maps to the same position without rewriting it', () => {
    const start = initialLimitState(1024)
    const { state: accepted } = run(start, [
      { type: 'sliderInput', position: positionFromLimit(4096) },
      { type: 'sliderCommit' },
      { type: 'commitSuccess' },
    ])
    expect(accepted.value).toBe(4096)

    // 4095 and 4096 share a slider position; a snapshot must win, and must not
    // raise a commit that would round 4095 up to 4096.
    const snapshot = step(accepted, { type: 'remoteSnapshot', value: 4095 })
    expect(snapshot.state.value).toBe(4095)
    expect(snapshot.state.position).toBe(positionFromLimit(4095))
    expect(snapshot.commit).toBeUndefined()
  })
})

describe('limit state: commits', () => {
  it('raises no commit when nothing was edited', () => {
    const start = initialLimitState(1024)
    expect(step(start, { type: 'sliderCommit' }).commit).toBeUndefined()
    expect(step(start, { type: 'numberCommit' }).commit).toBeUndefined()
  })

  it('raises no commit when the edit matches the committed value', () => {
    const start = initialLimitState(1024)
    const edited = step(start, { type: 'numberInput', raw: '1024' })
    expect(step(edited.state, { type: 'numberCommit' }).commit).toBeUndefined()
  })

  it('raises exactly one commit per commit event', () => {
    const start = initialLimitState(28)
    const one = run(start, [
      { type: 'numberInput', raw: '30' },
      { type: 'numberCommit' },
    ])
    expect(one.commits).toHaveLength(1)

    // A settle ends the edit; a commit with no new edit at all writes nothing.
    const settled = run(one.state, [{ type: 'commitSuccess' }])
    const andAgain = run(settled.state, [{ type: 'numberCommit' }])
    expect(andAgain.commits).toHaveLength(0)
  })

  it('still enqueues an edit made while a write is in flight', () => {
    const start = initialLimitState(28)
    const { state } = run(start, [
      { type: 'numberInput', raw: '30' },
      { type: 'numberCommit' },
    ])
    expect(state.pending).toBe(true)
    // The user moves on before the first write settles; the queue keeps the last
    // value, so the reducer must raise it rather than swallow the edit.
    const second = run(state, [
      { type: 'sliderInput', position: positionFromLimit(64) },
      { type: 'sliderCommit' },
    ])
    expect(second.commits).toEqual([{ next: 64, prev: 28, from: 'slider' }])
  })
})

describe('limit state: clamping', () => {
  it('clamps a typed value into the accepted range', () => {
    const low = step(initialLimitState(1024), { type: 'numberInput', raw: '8' })
    expect(low.state.value).toBe(16)
    const high = step(initialLimitState(1024), { type: 'numberInput', raw: '99999' })
    expect(high.state.value).toBe(4096)
  })

  it('clamps a raw value the same way', () => {
    expect(clampLimitValue(1)).toBe(16)
    expect(clampLimitValue(99999)).toBe(4096)
    expect(clampLimitValue(2048.4)).toBe(2048)
  })

  it('keeps the current value for unparsable text', () => {
    const state = step(initialLimitState(1024), { type: 'numberInput', raw: 'abc' })
    expect(state.state.value).toBe(1024)
    expect(state.state.source).toBe('number')
  })
})
