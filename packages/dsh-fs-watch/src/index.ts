/**
 * Host plugin entry for `dsh-fs-watch`.
 *
 * This build is the host-side skeleton: it registers the plugin config, the
 * `fsWatch` service, the single model-facing tool, the two skill entries, and
 * the per-agent system-prompt section.
 *
 * Not wired yet, each waiting on its own decision: per-agent session state, the
 * per-round workspace scan and change comparison, change injection, the write
 * lock on `fs/*` intents, the mute flow's scan integration, and state
 * persistence.
 * @module dsh-fs-watch
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Config as PluginConfig } from './config'
import { readRuleText, writeRuleText } from './host/rule-file'
import { RuleRemote } from './host/rule-remote'
import { registerRuleTool } from './host/rule-tool'
import { createFsWatchService } from './host/service'
import { registerSkillProviders } from './host/skill-providers'
import { registerSystemPromptSection } from './host/system-prompt'

export { Config } from './config'
export type { RuleMode } from './config'
export type { RuleSnapshot, RuleWriteResult } from './host/rule-remote'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs-watch'

/**
 * Required services: the tool registry for `fs_watch_rule` and the skill
 * registry for the two entries. The host row stays inactive in a profile
 * without them instead of throwing during apply.
 */
export const inject = ['tools', 'skills']

/**
 * Compose the host-side pieces whose decisions are settled.
 * @param ctx - plugin context; every registration below is an effect of it.
 * @param config - resolved plugin config; volatile fields are read on use.
 */
export function apply(ctx: Context, config: PluginConfig): void {
  ctx.provide('fsWatch', createFsWatchService())

  // A Cordis Service registers itself on the owning fiber and is removed with it,
  // so it is constructed at apply's top level rather than inside an effect: the
  // Client Remote descriptor names this namespace, and a service that appeared
  // and vanished inside an effect would race the Gateway's discovery.
  new RuleRemote(ctx, {
    readRules: sessionId => readRuleText(sessionId, config.initialRule.get()),
    writeRules: (sessionId, rules) => writeRuleText(sessionId, rules),
  })

  ctx.effect(() => registerRuleTool(ctx, {
    readRules: sessionId => readRuleText(sessionId, config.initialRule.get()),
    writeRules: (sessionId, ruleText) => writeRuleText(sessionId, ruleText),
  }), 'fs-watch rule tool')

  ctx.effect(() => registerSkillProviders(ctx), 'fs-watch skill providers')

  ctx.effect(() => registerSystemPromptSection(ctx), 'fs-watch system prompt')
}
