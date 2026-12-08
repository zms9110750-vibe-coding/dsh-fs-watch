import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { renderInjection } from '../src/shared/injection'
import type { PendingEvent } from '../src/host/state'

const ROOT = resolve('fixture-root')

/** One scan-origin event. */
function event(kind: PendingEvent['kind'], path: string): PendingEvent {
  return { kind, path, origin: 'scan' }
}

/** Local-time epoch so the expected timestamp is timezone-independent. */
const T = new Date(2026, 0, 2, 3, 4, 5).getTime()

describe('renderInjection', () => {
  it('renders nothing for an empty round', () => {
    expect(renderInjection([], { workspaceRoot: ROOT })).toBeNull()
  })

  it('joins up to five events line by line', () => {
    const mtimes = new Map<string, number | undefined>([['a.ts', T], ['b.ts', T]])
    const text = renderInjection([event('added', 'a.ts'), event('changed', 'b.ts')], {
      workspaceRoot: ROOT,
      mtimes,
    })
    expect(text).toBe([
      '新增 a.ts  2026-01-02 03:04:05',
      '更改 b.ts  2026-01-02 03:04:05',
    ].join('\n'))
  })

  it('renders nested paths relative to the workspace', () => {
    const text = renderInjection([event('removed', 'src/deep/a.ts')], { workspaceRoot: ROOT })
    expect(text).toBe('移除 src/deep/a.ts')
  })

  it('collapses more than five events into a folder summary', () => {
    const events: PendingEvent[] = [
      event('added', 'src/a.ts'),
      event('changed', 'src/b.ts'),
      event('changed', 'src/c.ts'),
      event('removed', 'docs/x.md'),
      event('removed', 'docs/y.md'),
      event('changed', 'docs/z.md'),
    ]
    expect(renderInjection(events, { workspaceRoot: ROOT })).toBe([
      '监听变化过多。1 新增，2 移除，3 更改。',
      '',
      'docs 有 2 移除，1 更改。',
      'src 有 1 新增，2 更改。',
    ].join('\n'))
  })

  it('leaves no double space when a modification time is missing', () => {
    const text = renderInjection([event('changed', 'a.ts')], { workspaceRoot: ROOT })
    expect(text).toBe('更改 a.ts')
    expect(text).not.toContain('  ')

    const partial = renderInjection([event('added', 'a.ts')], {
      workspaceRoot: ROOT,
      mtimes: new Map<string, number | undefined>([['a.ts', undefined]]),
    })
    expect(partial).toBe('新增 a.ts')
    expect(partial).not.toContain('  ')
  })
})
