/**
 * The two user- and model-facing messages, kept verbatim.
 *
 * They are constants, not templates: the wording is fixed by the approved
 * error-text document, and both name the exact skill and tool the model must
 * use to recover. Only the over-limit message has one runtime slot — the
 * configured cap — because the number reported must be the cap the user set.
 * No internal vocabulary (collections, snapshots, baselines) may appear here.
 *
 * The over-limit text is a state change, not a failed call: it is injected, not
 * returned from a tool. The write-lock text is the opposite — it is returned by
 * the denied tool call.
 * @module dsh-fs-watch/shared/messages
 */

/**
 * Returned when a write targets a path that changed since it was last read.
 * Three lines, verbatim.
 */
export const WRITE_LOCKED_MESSAGE = [
  '这个文件自上次追踪以来已经被改变。先阅读内容解除写锁定。',
  '用官方阅读工具或加载技能 dsh-fs-watch-tools 查看全部带解除锁定能力的工具。',
  '命令行工具无法追踪和解除锁定。',
].join('\n')

/**
 * The over-limit template, before the cap is substituted. `fs_watch_rule` and
 * the skill name are literal; only the cap is a placeholder.
 */
export const OVER_LIMIT_TEMPLATE = [
  '添加一个新的追踪时超过可追踪上限（<配置的上限数量>），现有追踪已清空，追踪规则已屏蔽全部。',
  '使用 fs_watch_rule 更改追踪规则限制在更小区域（规则匹配和git忽略文件规则相同）。',
  '加载技能 dsh-fs-watch 阅读详细信息和插件配置。',
].join('\n')

/** Placeholder standing in for the configured tracking cap. */
export const OVER_LIMIT_PLACEHOLDER = '<配置的上限数量>'

/**
 * Render the over-limit message with the configured cap substituted.
 * @param limit - the normalized tracking cap.
 * @returns the three-line message.
 */
export function renderOverLimitMessage(limit: number): string {
  return OVER_LIMIT_TEMPLATE.replace(OVER_LIMIT_PLACEHOLDER, String(limit))
}
