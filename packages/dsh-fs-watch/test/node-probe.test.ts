import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { NodeFileProbe, factsOf } from '../src/host/node-probe'

let root = ''
let logs: string[] = []
let probe: NodeFileProbe
let symlinkSupported = false

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'fs-watch-probe-'))
  await writeFile(join(root, 'a.ts'), 'a')
  await mkdir(join(root, 'src'), { recursive: true })
  await writeFile(join(root, 'src', 'b.ts'), 'bb')
  await mkdir(join(root, 'src', 'deep'), { recursive: true })
  await writeFile(join(root, 'src', 'deep', 'c.ts'), 'ccc')
  await mkdir(join(root, '.hidden'), { recursive: true })
  await writeFile(join(root, '.hidden', 'd.ts'), 'dddd')
  try {
    await symlink(join(root, 'src'), join(root, 'link-dir'), 'dir')
    await symlink(join(root, 'a.ts'), join(root, 'link-file'), 'file')
    symlinkSupported = true
  } catch {
    // Windows needs developer mode or elevation for symlinks; the assertions
    // below skip the link cases when creation is not permitted.
    symlinkSupported = false
  }
  logs = []
  probe = new NodeFileProbe({ debug: message => { logs.push(message) } })
})

afterAll(async () => {
  if (root !== '') await rm(root, { recursive: true, force: true })
})

describe('NodeFileProbe.listFiles', () => {
  it('lists regular files as workspace-relative POSIX paths', async () => {
    const listed: string[] = []
    for await (const path of probe.listFiles(root)) listed.push(path)
    expect(listed.sort()).toEqual(['.hidden/d.ts', 'a.ts', 'src/b.ts', 'src/deep/c.ts'])
  })

  it('lists dot-directory contents: filtering belongs to the rules, not the probe', async () => {
    const listed: string[] = []
    for await (const path of probe.listFiles(root)) listed.push(path)
    expect(listed).toContain('.hidden/d.ts')
  })

  it('does not follow symbolic links', async () => {
    if (!symlinkSupported) return
    const listed: string[] = []
    for await (const path of probe.listFiles(root)) listed.push(path)
    expect(listed).not.toContain('link-file')
    expect(listed.some(path => path.startsWith('link-dir/'))).toBe(false)
    expect(listed).toContain('src/b.ts')
  })

  it('treats an unreadable root as empty and logs instead of throwing', async () => {
    const localLogs: string[] = []
    const localProbe = new NodeFileProbe({ debug: message => { localLogs.push(message) } })
    const listed: string[] = []
    for await (const path of localProbe.listFiles(join(root, 'no-such-dir'))) listed.push(path)
    expect(listed).toEqual([])
    expect(localLogs.length).toBeGreaterThan(0)
  })
})

describe('NodeFileProbe.observe', () => {
  it('reports size and modification time', async () => {
    const info = await stat(join(root, 'src', 'b.ts'))
    const observed = await probe.observe(root, 'src/b.ts')
    expect(observed).not.toBeNull()
    expect(observed?.size).toBe(info.size)
    expect(observed?.mtimeMs).toBe(Math.trunc(info.mtimeMs))
  })

  it('returns null for a missing path', async () => {
    expect(await probe.observe(root, 'src/missing.ts')).toBeNull()
  })

  it('returns null for a directory', async () => {
    expect(await probe.observe(root, 'src')).toBeNull()
  })

  it('returns null for a symbolic link without observing its target', async () => {
    if (!symlinkSupported) return
    expect(await probe.observe(root, 'link-file')).toBeNull()
  })

  it('returns null instead of throwing when the root does not exist', async () => {
    expect(await probe.observe(join(root, 'no-such-dir'), 'a.ts')).toBeNull()
  })
})

describe('factsOf', () => {
  it('truncates a fractional modification time instead of rounding it', () => {
    // .999 is chosen so truncation and rounding disagree: 1706 vs 1707.
    const info = { size: 71, mtimeMs: 1796845201706.999 }
    expect(factsOf(info)).toEqual({ size: 71, mtimeMs: 1796845201706 })
  })

  it('keeps an already integral value unchanged', () => {
    expect(factsOf({ size: 1, mtimeMs: 1700000000000 })).toEqual({ size: 1, mtimeMs: 1700000000000 })
  })

  it('drops a half millisecond downward, as truncation does', () => {
    expect(factsOf({ size: 1, mtimeMs: 10.5 }).mtimeMs).toBe(10)
  })
})