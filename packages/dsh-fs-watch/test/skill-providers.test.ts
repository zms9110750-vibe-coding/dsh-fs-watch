import { describe, expect, it } from 'vitest'
import type { Context } from '@deepseek-ai/cordis'
import type { SkillCandidate, SkillProvider } from '@deepseek-ai/dsh-skill'
import type { MainSkillValues } from '../src/shared/skill-text'
import {
  MAIN_SKILL_NAME,
  SKILL_PROVIDER_NAME,
  TOOLS_SKILL_NAME,
  registerSkillProviders,
} from '../src/host/skill-providers'

/** Factory settings, matching the Config defaults. */
const VALUES: MainSkillValues = {
  autoTrackWrite: true,
  autoTrackRead: false,
  ruleMode: 'scan',
  notifyChanges: true,
  writeLock: true,
  trackLimit: 1024,
  persistState: false,
  initialRule: '**\n!*.tmp\n!*.temp\n!**/.*/**',
  userRulePanel: true,
}

/** Capture the provider a registration installs. */
function capture(values: () => MainSkillValues): SkillProvider {
  let provider: SkillProvider | undefined
  const ctx = {
    skills: {
      registerProvider: (factory: () => SkillProvider) => {
        provider = factory()
        return () => {}
      },
    },
  } as unknown as Context
  registerSkillProviders(ctx, { values })
  if (provider === undefined) throw new Error('no provider registered')
  return provider
}

/** The listed candidates, narrowed past the observation variant. */
async function candidatesOf(provider: SkillProvider): Promise<readonly SkillCandidate[]> {
  const listed = await provider.list({})
  if (!Array.isArray(listed)) throw new Error('provider returned an observation instead of candidates')
  return listed as readonly SkillCandidate[]
}

/** The candidate for one skill name. */
async function candidateOf(provider: SkillProvider, name: string): Promise<SkillCandidate> {
  const found = (await candidatesOf(provider)).find(candidate => candidate.name === name)
  if (found === undefined) throw new Error(`missing candidate ${name}`)
  return found
}

describe('skill providers', () => {
  it('registers one provider serving both skills', async () => {
    const provider = capture(() => VALUES)
    expect(provider.name).toBe(SKILL_PROVIDER_NAME)
    const candidates = await candidatesOf(provider)
    expect(candidates.map(candidate => candidate.name)).toEqual([MAIN_SKILL_NAME, TOOLS_SKILL_NAME])
  })

  it('renders the main body from the given values', async () => {
    const provider = capture(() => VALUES)
    const definition = await provider.get(await candidateOf(provider, MAIN_SKILL_NAME), {})
    expect(definition?.content.startsWith('# 文件监听')).toBe(true)
    expect(definition?.content).toContain('| 追踪上限 | 1024 |')
    expect(definition?.content).toContain('| 写工具自动追踪 | 开 |')
    expect(definition?.content).toContain('| 读工具自动追踪 | 关 |')
    expect(definition?.content).toContain('!**/.*/**')
    // The placeholder text must be gone for good.
    expect(definition?.content).not.toContain('正文尚未实现')
  })

  it('reflects a setting changed after registration', async () => {
    let current = VALUES
    const provider = capture(() => current)
    const first = await provider.get(await candidateOf(provider, MAIN_SKILL_NAME), {})
    expect(first?.content).toContain('| 追踪上限 | 1024 |')

    current = { ...VALUES, trackLimit: 64, writeLock: false, initialRule: '**' }
    const second = await provider.get(await candidateOf(provider, MAIN_SKILL_NAME), {})
    expect(second?.content).toContain('| 追踪上限 | 64 |')
    expect(second?.content).toContain('| 写入锁定 | 关 |')
    expect(second?.content).not.toContain('!*.tmp')
  })

  it('renders the empty tool list while no declarations exist', async () => {
    const provider = capture(() => VALUES)
    const definition = await provider.get(await candidateOf(provider, TOOLS_SKILL_NAME), {})
    expect(definition?.content).toBe('# 工具清单\n\n现在没有登记额外的工具。只有官方读工具能解除写锁。')
    expect(definition?.invocation.userInvocable).toBe(false)
  })
})
