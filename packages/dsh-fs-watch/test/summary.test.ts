import { dirname, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { formatChangeTime, summarizeChanges } from '../src/shared/summary'
import type { ChangeEvent, FileFact } from '../src/shared/summary'

const root = resolve('fixture-root')
const at = (...segments: string[]): string => resolve(root, ...segments)

/** Reference instant: 2026-01-02 03:04:05 local time. */
const NOW = new Date(2026, 0, 2, 3, 4, 5).getTime()
const options = { workspaceRoot: root, now: NOW }

/** One side of a change. */
function fact(size: number, mtimeMs: number): FileFact {
  return { size, mtimeMs }
}

/** A changed event with visible before and after values. */
function changed(path: string): ChangeEvent {
  return { kind: 'changed', path, before: fact(1, NOW), after: fact(2, NOW) }
}

/** An added event. */
function added(path: string): ChangeEvent {
  return { kind: 'added', path, before: null, after: fact(2, NOW) }
}

/** A removed event. */
function removed(path: string): ChangeEvent {
  return { kind: 'removed', path, before: fact(1, NOW), after: null }
}

describe('summarizeChanges: nothing to report', () => {
  it('returns no lines for an empty change set', () => {
    expect(summarizeChanges([], options)).toEqual([])
  })
})

describe('summarizeChanges: up to five events are listed one per line', () => {
  it('lists exactly five events individually', () => {
    const events: ChangeEvent[] = [
      added(at('a.ts')),
      removed(at('b.ts')),
      changed(at('c.ts')),
      added(at('d.ts')),
      changed(at('e.ts')),
    ]
    expect(summarizeChanges(events, options)).toEqual([
      '新增 a.ts  新增->2B  新增->03:04:05',
      '移除 b.ts  1B->移除  03:04:05->移除',
      '更改 c.ts  1B->2B  03:04:05->03:04:05',
      '新增 d.ts  新增->2B  新增->03:04:05',
      '更改 e.ts  1B->2B  03:04:05->03:04:05',
    ])
  })

  it('renders size and time columns with two spaces between cells', () => {
    const lines = summarizeChanges([{ kind: 'changed', path: at('src', 'a.ts'), before: fact(21, NOW - 3600_000), after: fact(31, NOW) }], options)
    expect(lines).toEqual(['更改 src/a.ts  21B->31B  02:04:05->03:04:05'])
  })

  it('renders an addition as 新增 on the left of both cells', () => {
    expect(summarizeChanges([added(at('a.ts'))], options))
      .toEqual(['新增 a.ts  新增->2B  新增->03:04:05'])
  })

  it('renders a removal as 移除 on the right of both cells', () => {
    expect(summarizeChanges([removed(at('a.ts'))], options))
      .toEqual(['移除 a.ts  1B->移除  03:04:05->移除'])
  })

  it('renders a root-level file without a folder prefix', () => {
    expect(summarizeChanges([added(at('notes.md'))], options))
      .toEqual(['新增 notes.md  新增->2B  新增->03:04:05'])
  })

  it('renders an outside path as an absolute path', () => {
    const outside = resolve(root, '..', 'outside', 'a.ts')
    const lines = summarizeChanges([{ kind: 'added', path: outside, before: null, after: fact(3, NOW) }], options)
    expect(lines).toEqual([`新增 ${outside}  新增->3B  新增->03:04:05`])
  })

  it('keeps both sides on a cross-day change', () => {
    const earlier = new Date(2026, 0, 1, 23, 10, 0).getTime()
    const lines = summarizeChanges([{ kind: 'changed', path: at('a.ts'), before: fact(5, earlier), after: fact(6, NOW) }], options)
    expect(lines).toEqual(['更改 a.ts  5B->6B  01-01 23:10->03:04:05'])
  })
})

describe('summarizeChanges: six events switch to folder summary', () => {
  const events: ChangeEvent[] = [
    added(at('src', 'a.ts')),
    changed(at('src', 'b.ts')),
    changed(at('src', 'deep', 'c.ts')),
    removed(at('docs', 'x.md')),
    removed(at('docs', 'y.md')),
    changed(at('docs', 'z.md')),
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

  it('never prints sizes or times in the folder summary', () => {
    const lines = summarizeChanges(events, options)
    expect(lines.join('\n')).not.toContain('B')
    expect(lines.join('\n')).not.toContain('->')
  })

  it('writes only the kinds a folder actually has', () => {
    const onlyChanged: ChangeEvent[] = [
      changed(at('a', '1.ts')),
      changed(at('a', '2.ts')),
      changed(at('b', '1.ts')),
      changed(at('b', '2.ts')),
      changed(at('c', '1.ts')),
      changed(at('c', '2.ts')),
    ]
    expect(summarizeChanges(onlyChanged, options).slice(1)).toEqual([
      '',
      'a 有 2 更改。',
      'b 有 2 更改。',
      'c 有 2 更改。',
    ])
  })

  it('writes all three kinds in the order added, removed, changed', () => {
    const mixed: ChangeEvent[] = [
      changed(at('pkg', 'a.ts')),
      removed(at('pkg', 'b.ts')),
      added(at('pkg', 'c.ts')),
      changed(at('pkg', 'd.ts')),
      removed(at('pkg', 'e.ts')),
      added(at('pkg', 'f.ts')),
    ]
    expect(summarizeChanges(mixed, options)).toEqual([
      '监听变化过多。2 新增，2 移除，2 更改。',
      '',
      'pkg 有 2 新增，2 移除，2 更改。',
    ])
  })

  it('orders equal totals by folder path, not by input order', () => {
    const tied: ChangeEvent[] = [
      changed(at('c', '1.ts')),
      changed(at('a', '1.ts')),
      changed(at('b', '1.ts')),
      changed(at('b', '2.ts')),
      changed(at('a', '2.ts')),
      changed(at('c', '2.ts')),
    ]
    expect(summarizeChanges(tied, options).slice(2)).toEqual([
      'a 有 2 更改。',
      'b 有 2 更改。',
      'c 有 2 更改。',
    ])
  })

  it('orders folders by event count first, then by path', () => {
    const ordered: ChangeEvent[] = [
      changed(at('small', '1.ts')),
      changed(at('big', '1.ts')),
      changed(at('big', '2.ts')),
      changed(at('big', '3.ts')),
      changed(at('mid', '1.ts')),
      changed(at('mid', '2.ts')),
    ]
    expect(summarizeChanges(ordered, options).slice(2)).toEqual([
      'big 有 3 更改。',
      'mid 有 2 更改。',
      'small 有 1 更改。',
    ])
  })

  it('reports a root-level file under .', () => {
    const rootMixed: ChangeEvent[] = [
      added(at('root.md')),
      changed(at('src', '1.ts')),
      changed(at('src', '2.ts')),
      changed(at('src', '3.ts')),
      changed(at('src', '4.ts')),
      changed(at('src', '5.ts')),
    ]
    expect(summarizeChanges(rootMixed, options).slice(2)).toEqual([
      'src 有 5 更改。',
      '. 有 1 新增。',
    ])
  })

  it('lists at most five folders and reports the remainder', () => {
    const many: ChangeEvent[] = ['a', 'b', 'c', 'd', 'e', 'f'].map(name => changed(at(name, '1.ts')))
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
    const many: ChangeEvent[] = names.map(name => added(at(name, '1.ts')))
    const lines = summarizeChanges(many, options)
    expect(lines.slice(2, -1)).toHaveLength(5)
    expect(lines.at(-1)).toBe('除此之外还涉及 3 个文件夹。')
  })

  it('uses the absolute parent directory for a folder outside the workspace', () => {
    const outside = resolve(root, '..', 'outside', 'a.ts')
    const events: ChangeEvent[] = [
      ...['1', '2', '3', '4', '5'].map(name => changed(at('src', `${name}.ts`))),
      { kind: 'added', path: outside, before: null, after: fact(1, NOW) },
    ]
    expect(summarizeChanges(events, options).slice(2)).toEqual([
      'src 有 5 更改。',
      `${dirname(outside)} 有 1 新增。`,
    ])
  })
})

describe('formatChangeTime', () => {
  const reference = new Date(2026, 11, 10, 2, 0, 0).getTime()

  it('shows only the clock for the same day', () => {
    expect(formatChangeTime(new Date(2026, 11, 10, 2, 19, 20).getTime(), reference)).toBe('02:19:20')
  })

  it('shows month and day with the clock for another day this year', () => {
    expect(formatChangeTime(new Date(2026, 11, 9, 23, 10, 0).getTime(), reference)).toBe('12-09 23:10')
  })

  it('shows the full date for another year', () => {
    expect(formatChangeTime(new Date(2025, 11, 31, 23, 59, 0).getTime(), reference)).toBe('2025-12-31 23:59')
  })

  it('pads every component', () => {
    expect(formatChangeTime(new Date(2026, 0, 2, 8, 7, 6).getTime(), reference)).toBe('01-02 08:07')
  })
})
