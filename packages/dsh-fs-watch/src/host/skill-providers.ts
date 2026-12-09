/**
 * The two skill entries this plugin publishes.
 *
 * They are providers, not runtime registrations, because the bodies must show
 * live state (the current nine settings, the declared tool names) and a provider's
 * `get()` runs on every load while the catalog only caches summaries.
 *
 * Names and descriptions are contracts: the system prompt and both error texts
 * name the skills, so they must not drift once published. Bodies are rendered per
 * `get()` call from the values the caller hands in, so a load always shows the
 * configuration that is in force at that moment.
 * @module dsh-fs-watch/host/skill-providers
 */

import type { Context } from '@deepseek-ai/cordis'
import type { MainSkillValues } from '../shared/skill-text'
import { renderMainSkillText, renderToolsSkillText } from '../shared/skill-text'
import type {
  SkillCandidate,
  SkillDefinition,
  SkillLookupOptions,
  SkillProvider,
} from '@deepseek-ai/dsh-skill'

/** Registry name of this provider (one provider serves both skills). */
export const SKILL_PROVIDER_NAME = 'fs-watch'

/** Main skill: behavior, the nine settings, current values, recovery steps. */
export const MAIN_SKILL_NAME = 'dsh-fs-watch'

/** Companion skill: the three tool-declaration lists. */
export const TOOLS_SKILL_NAME = 'dsh-fs-watch-tools'

/**
 * Precedence rank. Lower wins, so 240 sits below the runtime rank (250): a user's
 * own runtime registration of the same name intentionally shadows this provider.
 */
export const SKILL_RANK = 240

/** Main skill routing description; named by the system prompt and error text B. */
const MAIN_SKILL_DESCRIPTION = '文件监听插件：拦什么、九个配置各管什么、当前配置，以及被拦住后怎么恢复。'

/** Tool-list skill routing description; named by error text A. */
const TOOLS_SKILL_DESCRIPTION = '文件监听插件登记的三类工具：会自动追踪、会自动取消追踪、能解除写锁。'

/** No declared tools yet: every kind list is empty and only `read` releases a lock. */
export const EMPTY_TOOL_GROUPS = {
  track: [],
  untrack: [],
  unlock: [],
  officialReadTool: 'read',
} as const

/** Locator carried from `list()` back into `get()`. */
type SkillLocator = typeof MAIN_SKILL_NAME | typeof TOOLS_SKILL_NAME

/** One candidate per published skill. */
const CANDIDATES: readonly (SkillCandidate & { readonly locator: SkillLocator })[] = [
  {
    name: MAIN_SKILL_NAME,
    description: MAIN_SKILL_DESCRIPTION,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'custom',
    provider: SKILL_PROVIDER_NAME,
    rank: SKILL_RANK,
    locator: MAIN_SKILL_NAME,
  },
  {
    name: TOOLS_SKILL_NAME,
    description: TOOLS_SKILL_DESCRIPTION,
    invocation: { modelInvocable: true, userInvocable: false },
    source: 'custom',
    provider: SKILL_PROVIDER_NAME,
    rank: SKILL_RANK,
    locator: TOOLS_SKILL_NAME,
  },
]

/**
 * Render one candidate's body from the values in force right now.
 * @param candidate - the winning candidate produced by {@link CANDIDATES}.
 * @param values - current settings, read on every call.
 * @returns the definition, or undefined for a foreign locator.
 */
function definitionFor(candidate: SkillCandidate, values: MainSkillValues): SkillDefinition | undefined {
  const content = candidate.locator === MAIN_SKILL_NAME
    ? renderMainSkillText(values)
    : candidate.locator === TOOLS_SKILL_NAME
      ? renderToolsSkillText(EMPTY_TOOL_GROUPS)
      : undefined
  if (content === undefined) return undefined
  return {
    name: candidate.name,
    description: candidate.description,
    invocation: candidate.invocation,
    source: candidate.source,
    provider: candidate.provider,
    content,
  }
}

/** What the provider needs from the plugin. */
export interface SkillProviderOptions {
  /** Current settings; read on every `get()`, never captured once. */
  readonly values: () => MainSkillValues
}

/**
 * Register the provider that serves both skills.
 *
 * `get()` renders from `options.values()` on every call, so a skill loaded after
 * the user changed a setting shows the new value without a restart.
 * @param ctx - plugin context; the registration is an effect owned by it.
 * @param options - reader of the current settings.
 * @returns the Cordis effect disposer.
 */
export function registerSkillProviders(ctx: Context, options: SkillProviderOptions): () => void {
  return ctx.skills.registerProvider((): SkillProvider => ({
    name: SKILL_PROVIDER_NAME,
    list: (_options: SkillLookupOptions) => Promise.resolve(CANDIDATES),
    get: (candidate: SkillCandidate, _lookup: SkillLookupOptions) =>
      Promise.resolve(definitionFor(candidate, options.values())),
  }))
}
