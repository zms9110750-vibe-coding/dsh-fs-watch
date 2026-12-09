import { describe, expect, it } from 'vitest'
import { SerialCommitQueue } from '../src/client/commit-queue'

/** A commit whose settlement is controlled by the test. */
function controlled() {
  const calls: number[] = []
  const settlers: Array<() => void> = []
  const commit = (value: number): Promise<void> => {
    calls.push(value)
    return new Promise<void>((resolve) => { settlers.push(resolve) })
  }
  return { calls, settlers, commit }
}

describe('SerialCommitQueue', () => {
  it('runs the first push immediately', () => {
    const { calls, commit } = controlled()
    const queue = new SerialCommitQueue<number>(commit)
    queue.push(1)
    expect(calls).toEqual([1])
    expect(queue.busy).toBe(true)
  })

  it('collapses pushes made while a commit is in flight into the last one', async () => {
    const { calls, settlers, commit } = controlled()
    const queue = new SerialCommitQueue<number>(commit)
    queue.push(1)
    queue.push(2)
    queue.push(3)
    expect(calls).toEqual([1])

    settlers[0]?.()
    await Promise.resolve()
    await Promise.resolve()
    // Only the last pending value runs.
    expect(calls).toEqual([1, 3])
  })

  it('returns to idle after the successor settles', async () => {
    const { settlers, commit } = controlled()
    const queue = new SerialCommitQueue<number>(commit)
    queue.push(1)
    queue.push(2)
    settlers[0]?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(queue.busy).toBe(true)
    settlers[1]?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(queue.busy).toBe(false)
  })

  it('keeps running after a commit rejects', async () => {
    let attempts = 0
    const queue = new SerialCommitQueue<number>(async () => {
      attempts += 1
      if (attempts === 1) throw new Error('boom')
    })
    queue.push(1)
    await Promise.resolve()
    await Promise.resolve()
    queue.push(2)
    await Promise.resolve()
    await Promise.resolve()
    expect(attempts).toBe(2)
  })

  it('drops a queued successor on dispose', async () => {
    const { calls, settlers, commit } = controlled()
    const queue = new SerialCommitQueue<number>(commit)
    queue.push(1)
    queue.push(2)
    queue.dispose()
    settlers[0]?.()
    await Promise.resolve()
    await Promise.resolve()
    expect(calls).toEqual([1])
    expect(queue.busy).toBe(false)
  })
})
