/**
 * Host plugin entry for `dsh-fs-watch`.
 *
 * This build registers the plugin config, the `fsWatch` service, the single
 * model-facing tool, the two skill entries, the per-agent system-prompt section,
 * and the per-turn scan (facts from `node:fs`, state per main session).
 *
 * Change injection, the mute flow, and the write lock are wired here; state
 * persistence is the remaining batch.
 * @module dsh-fs-watch
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Config as PluginConfig } from './config'
import { RULE_MODE_SCAN } from './config'
import { registerWriteLock } from './host/lock'
import { NodeFileProbe } from './host/node-probe'
import { readRuleText, writeRuleText } from './host/rule-file'
import { RuleRemote } from './host/rule-remote'
import { registerRuleTool } from './host/rule-tool'
import { ScanDriver } from './host/scan-driver'
import { createFsWatchService } from './host/service'
import { SessionStates } from './host/sessions'
import { Persistence } from './host/store'
import { registerReadTracking } from './host/read-track'
import { registerSkillProviders } from './host/skill-providers'
import { registerRuntimeContext } from './host/runtime-context'
import { registerSystemPromptSection } from './host/system-prompt'
import { registerTurnScan } from './host/turn-scan'
import { clampTrackLimit } from './shared/limit'

export { Config } from './config'
export type { RuleMode } from './config'
export type { RuleSnapshot, RuleWriteResult } from './host/rule-remote'
export type { SessionState } from './host/sessions'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'fs-watch'

/**
 * Required services: the tool registry for `fs_watch_rule` and the skill
 * registry for the two entries. The host row stays inactive in a profile
 * without them instead of throwing during apply.
 */
export const inject = ['tools', 'skills', 'systemPrompt']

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

  // Skills render from the settings in force at load time, so the reader is passed
  // in rather than the values: a provider built here must not freeze them.
  ctx.effect(() => registerSkillProviders(ctx, {
    values: () => ({
      autoTrackWrite: config.autoTrackWrite.get(),
      autoTrackRead: config.autoTrackRead.get(),
      ruleMode: config.ruleMode.get(),
      notifyChanges: config.notifyChanges.get(),
      writeLock: config.writeLock.get(),
      trackLimit: clampTrackLimit(config.trackLimit.get()),
      persistState: config.persistState.get(),
      initialRule: config.initialRule.get(),
      userRulePanel: config.userRulePanel.get(),
    }),
  }), 'fs-watch skill providers')

  ctx.effect(() => registerSystemPromptSection(ctx), 'fs-watch system prompt')

  // Per-session scan state plus the per-turn scan. The probe reads facts with
  // `node:fs`; the registry keeps subagents out and drops a session's state when
  // its agent goes away.
  const log = { debug: (message: string): void => { ctx.logger.debug(message) } }
  const probe = new NodeFileProbe(log)
  const persistence = new Persistence({ enabled: () => config.persistState.get(), log })
  const sessions = new SessionStates(log, sessionId => persistence.restore(sessionId))
  const driver = new ScanDriver(probe)
  ctx.effect(() => {
    const off = ctx.on('agent/disposed', ({ agent }) => {
      sessions.delete(String(agent.id))
      return undefined
    })
    return () => {
      off()
      sessions.dispose()
      persistence.close()
    }
  }, 'fs-watch session states')
  ctx.effect(() => registerTurnScan(ctx, {
    sessions,
    driver,
    readRules: sessionId => readRuleText(sessionId, config.initialRule.get()),
    writeRules: (sessionId, rules) => writeRuleText(sessionId, rules),
    cap: () => clampTrackLimit(config.trackLimit.get()),
    notifyChanges: () => config.notifyChanges.get(),
    enabled: () => config.ruleMode.get() === RULE_MODE_SCAN,
    log,
    persistence,
  }), 'fs-watch per-turn scan')

  // Changes found at turn close are read by the next request from this context
  // contribution, so the model sees them before answering instead of after.
  ctx.effect(() => registerRuntimeContext(ctx, { sessions }), 'fs-watch runtime context')

  ctx.effect(() => registerWriteLock(ctx, {
    sessions,
    probe,
    enabled: () => config.writeLock.get(),
    autoTrackWrite: () => config.autoTrackWrite.get(),
    log,
  }), 'fs-watch write lock')

  // The read side: a successful read is what releases the lock and refreshes the
  // recorded facts; `autoTrackRead` decides whether a read also starts tracking.
  ctx.effect(() => registerReadTracking(ctx, {
    sessions,
    probe,
    autoTrackRead: () => config.autoTrackRead.get(),
    log,
  }), 'fs-watch read tracking')
}
