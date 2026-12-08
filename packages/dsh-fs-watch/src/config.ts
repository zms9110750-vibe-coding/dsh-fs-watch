/**
 * The nine plugin settings. Field order is the detail page's group order
 * (tracking scope → notification and locking → storage), and every field is
 * `.volatile()` so an edit takes effect without reloading the plugin.
 * @module dsh-fs-watch/config
 */

import Schema from '@deepseek-ai/schemastery'
import { DEFAULT_RULE_TEXT } from './shared/rules'

/** Scan mode: rules drive a workspace walk on every request round. */
export const RULE_MODE_SCAN = 'scan'

/** Filter mode: rules only filter paths that auto-tracking already picked up. */
export const RULE_MODE_FILTER = 'filter'

/** The two rule modes. */
export type RuleMode = typeof RULE_MODE_SCAN | typeof RULE_MODE_FILTER

/** Rule modes as a value list; the schema derives its union from it. */
export const RULE_MODES = [RULE_MODE_SCAN, RULE_MODE_FILTER] as const

/**
 * Plugin config schema. Descriptions are the first sentence of each documented
 * setting, kept single-line so the generated form stays one paragraph per row.
 */
export const Config = Schema.object({
  autoTrackWrite: Schema.boolean()
    .default(true)
    .description('这些工具在调用时，会自动把目标文件纳入追踪。')
    .volatile(),
  autoTrackRead: Schema.boolean()
    .default(false)
    .description('这些工具在调用时，会自动把目标文件纳入追踪。')
    .volatile(),
  ruleMode: Schema.union(RULE_MODES)
    .default(RULE_MODE_SCAN)
    .description('扫盘：用 tool 改变规则时和每个请求回合，都扫描工作区。')
    .volatile(),
  initialRule: Schema.string()
    .default(DEFAULT_RULE_TEXT)
    .description('新建会话时复制给它的追踪规则；不影响已经存在的会话。')
    .volatile(),
  userRulePanel: Schema.boolean()
    .default(true)
    .description('在工作区注册一个面板，可以编辑规则。')
    .volatile(),
  notifyChanges: Schema.boolean()
    .default(true)
    .description('发起请求时注入上下文，携带变化的文件列表。')
    .volatile(),
  writeLock: Schema.boolean()
    .default(true)
    .description('追踪的文件变化后，拦截写工具。')
    .volatile(),
  trackLimit: Schema.number()
    .default(1024)
    .description('本会话最多追踪多少个文件（16–4096）。')
    .volatile(),
  persistState: Schema.boolean()
    .default(false)
    .description('追踪状态写进本地数据库，关掉会话后仍保留。')
    .volatile(),
})

/**
 * Resolved configuration type, derived from the schema so the volatile
 * reference types come from one place instead of being restated by hand.
 */
export type Config = ReturnType<typeof Config>
