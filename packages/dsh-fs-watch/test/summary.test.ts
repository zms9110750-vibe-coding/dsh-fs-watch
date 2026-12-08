import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatChangeTime, summarizeChanges } from '../src/shared/summary'
import type { ChangeEvent } from '../src/shared/summary'

const root = resolve('fixture-root')
const at = (...segments: string[]): string => resolve(root, ...segments)
const options = { workspaceRoot: root }

/** Local-time epoch so the expected timestamp is timezone-independent. */
const T = new Date(2026, 0, 2, 3, 4, 5).getTime()

describe('summarizeChanges: nothing to report', () => {
  it('returns no lines for an empty change set', () => {
    expect(summarizeChanges([], options)).toEqual([])
  })
})

describe('summarizeChanges: up to five events are listed one per line', () => {
  it('lists exactly five events individually', () => {
    const events: ChangeEvent[] = [
      { kind: 'added', path: at('a.ts') },
      { kind: 'removed', path: at('b.ts') },
      { kind: 'changed', path: at('c.ts') },
      { kind: 'added', path: at('d.ts') },
      { kind: 'changed', path: at('e.ts') },
    ]
    expect(summarizeChanges(events, options)).toEqual([
      '新增 a.ts',
      '移除 b.ts',
      '更改 c.ts',
      '新增 d.ts',
      '更改 e.ts',
    ])
  })

  it('renders size and modification time with two spaces between segments', () => {
    const lines = summarizeChanges([{ kind: 'added', path: at('src', 'a.ts'), size: 12, mtime: T }], options)
    expect(lines).toEqual(['新增 src/a.ts  12B  2026-01-02 03:04:05'])
  })

  it('omits a missing segment without leaving a double space', () => {
    expect(summarizeChanges([{ kind: 'changed', path: at('a.ts') }], options))
      .toEqual(['更改 a.ts'])
    expect(summarizeChanges([{ kind: 'changed', path: at('a.ts'), size: 7 }], options))
      .toEqual(['更改 a.ts  7B'])
    expect(summarizeChanges([{ kind: 'removed', path: at('a.ts'), mtime: T }], options))
      .toEqual(['移除 a.ts  2026-01-02 03:04:05'])
  })

  it('renders a root-level file without a folder prefix', () => {
    expect(summarizeChanges([{ kind: 'added', path: at('notes.md') }], options))
      .toEqual(['新增 notes.md'])
  })

  it('renders an outside path as an absolute path', () => {
    const outside = resolve(root, '..', 'outside', 'a.ts')
    expect(summarizeChanges([{ kind: 'added', path: outside }], options))
      .toEqual([`新增 ${outside}`])
  })
})

describe('summarizeChanges: six events switch to folder summary', () => {
  const events: ChangeEvent[] = [
    { kind: 'added', path: at('src', 'a.ts') },
    { kind: 'changed', path: at('src', 'b.ts') },
    { kind: 'changed', path: at('src', 'deep', 'c.ts') },
    { kind: 'removed', path: at('docs', 'x.md') },
    { kind: 'removed', path: at('docs', 'y.md') },
    { kind: 'changed', path: at('docs', 'z.md') },
  ]

  it('renders totals, a blank line, and one line per folder', () => {
    expect(summarizeChanges(events, options)).toEqual([
      '监听变化过多。1 新增，2 移除，3 更改。',
      '',
      'docs 有 2 移除，1 更改。',
      'src 有 1 新增，1 更改。',
      'src/deep 有 1 更改。',
    ])
  })

  it('writes only the kinds a folder actually has', () => {
    const onlyChanged: ChangeEvent[] = [
      { kind: 'changed', path: at('a', '1.ts') },
      { kind: 'changed', path: at('a', '2.ts') },
      { kind: 'changed', path: at('b', '1.ts') },
      { kind: 'changed', path: at('b', '2.ts') },
      { kind: 'changed', path: at('c', '1.ts') },
      { kind: 'changed', path: at('c', '2.ts') },
    ]
    expect(summarizeChanges(onlyChanged, options)).toEqual([
      '监听变化过多。0 新增，0 移除，6 更改。',
      '',
      'a 有 2 更改。',
      'b 有 2 更改。',
      'c 有 2 更改。',
    ])
  })

  it('writes all three kinds in the order added, removed, changed', () => {
    const mixed: ChangeEvent[] = [
      { kind: 'changed', path: at('pkg', 'a.ts') },
      { kind: 'removed', path: at('pkg', 'b.ts') },
      { kind: 'added', path: at('pkg', 'c.ts') },
      { kind: 'changed', path: at('pkg', 'd.ts') },
      { kind: 'removed', path: at('pkg', 'e.ts') },
      { kind: 'added', path: at('pkg', 'f.ts') },
    ]
    expect(summarizeChanges(mixed, options)).toEqual([
      '监听变化过多。2 新增，2 移除，2 更改。',
      '',
      'pkg 有 2 新增，2 移除，2 更改。',
    ])
  })

  it('orders equal totals by folder path, not by input order', () => {
    const tied: ChangeEvent[] = [
      { kind: 'changed', path: at('c', '1.ts') },
      { kind: 'changed', path: at('a', '1.ts') },
      { kind: 'changed', path: at('b', '1.ts') },
      { kind: 'changed', path: at('b', '2.ts') },
      { kind: 'changed', path: at('a', '2.ts') },
      { kind: 'changed', path: at('c', '2.ts') },
    ]
    expect(summarizeChanges(tied, options).slice(2)).toEqual([
      'a 有 2 更改。',
      'b 有 2 更改。',
      'c 有 2 更改。',
    ])
  })

  it('orders folders by event count first, then by path', () => {
    const ordered: ChangeEvent[] = [
      { kind: 'changed', path: at('small', '1.ts') },
      { kind: 'changed', path: at('big', '1.ts') },
      { kind: 'changed', path: at('big', '2.ts') },
      { kind: 'changed', path: at('big', '3.ts') },
      { kind: 'changed', path: at('mid', '1.ts') },
      { kind: 'changed', path: at('mid', '2.ts') },
    ]
    expect(summarizeChanges(ordered, options).slice(2)).toEqual([
      'big 有 3 更改。',
      'mid 有 2 更改。',
      'small 有 1 更改。',
    ])
  })

  it('reports a root-level file under .', () => {
    const rootMixed: ChangeEvent[] = [
      { kind: 'added', path: at('root.md') },
      { kind: 'changed', path: at('src', '1.ts') },
      { kind: 'changed', path: at('src', '2.ts') },
      { kind: 'changed', path: at('src', '3.ts') },
      { kind: 'changed', path: at('src', '4.ts') },
      { kind: 'changed', path: at('src', '5.ts') },
    ]
    expect(summarizeChanges(rootMixed, options).slice(2)).toEqual([
      'src 有 5 更改。',
      '. 有 1 新增。',
    ])
  })

  it('lists at most five folders and reports the remainder', () => {
    const many: ChangeEvent[] = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => ({
      kind: 'changed' as const,
      path: at(name, '1.ts'),
    }))
    expect(summarizeChanges(many, options)).toEqual([
      '监听变化过多。0 新增，0 移除，6 更改。',
      '',
      'a 有 1 更改。',
      'b 有 1 更改。',
      'c 有 1 更改。',
      'd 有 1 更改。',
      'e 有 1 更改。',
      '除此之外还涉及 1 个文件夹。',
    ])
  })

  it('reports the exact remainder for many folders', () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
    const many: ChangeEvent[] = names.map(name => ({ kind: 'added' as const, path: at(name, '1.ts') }))
    const lines = summarizeChanges(many, options)
    expect(lines.slice(2, -1)).toHaveLength(5)
    expect(lines.at(-1)).toBe('除此之外还涉及 3 个文件夹。')
  })

  it('uses the absolute parent directory for a folder outside the workspace', () => {
    const outside = resolve(root, '..', 'outside', 'a.ts')
    const events: ChangeEvent[] = [
      ...['1', '2', '3', '4', '5'].map(name => ({ kind: 'changed' as const, path: at('src', `${name}.ts`) })),
      { kind: 'added', path: outside },
    ]
    expect(summarizeChanges(events, options).slice(2)).toEqual([
      'src 有 5 更改。',
      `${dirname(outside)} 有 1 新增。`,
    ])
  })
})

describe('formatChangeTime', () => {
  it('renders local time with zero padding', () => {
    expect(formatChangeTime(new Date(2026, 10, 9, 8, 7, 6).getTime())).toBe('2026-11-09 08:07:06')
  })
})
