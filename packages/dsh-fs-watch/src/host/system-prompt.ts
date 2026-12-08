/**
 * The static capability section of the system prompt.
 *
 * It is one fixed paragraph, registered per agent on `agent.ctx` (not globally),
 * because it speaks about this session's behaviour. The wording never varies
 * with configuration: a section that changed with a setting would invalidate the
 * cached request prefix on every edit. Everything that varies lives in the
 * `dsh-fs-watch` skill instead.
 *
 * The per-agent register is owned by the agent's scope but its disposer is kept
 * here too, so unloading the plugin also drops the sections it installed.
 * @module dsh-fs-watch/host/system-prompt
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-system-prompt'

/** Section name; a scoped duplicate of this name would throw, so it is unique here. */
export const SYSTEM_PROMPT_SECTION_NAME = 'fs-watch'

/** Section order. 900 places it just before the file-reference section. */
export const SYSTEM_PROMPT_SECTION_ORDER = 900

/** The section text, verbatim from the approved wording. */
export const SYSTEM_PROMPT_TEXT = [
  '本会话启用文件监听插件，按当前配置可能有以下行为：',
  '- 被追踪文件的变动会在轮次之间注入上下文',
  '- 被追踪的文件若在你上次读过之后变过，写会被拒绝；先读它，或用 read 解锁后再写',
  '- 命令行、子 ai 与其他外部写入不会被自动纳入追踪，也无法解除写锁',
  '- 追踪数量过多时会清空追踪并屏蔽规则；用 fs_watch_rule 查看规则，用 fs_watch_rule 修改规则',
  '- 当前配置与更多行为：加载 dsh-fs-watch 查看',
].join('\n')

/**
 * Install the section on every live agent, and on every agent created later.
 * @param ctx - plugin context; listeners are its effects.
 * @returns a disposer dropping the sections installed on live agents.
 */
export function registerSystemPromptSection(ctx: Context): () => void {
  const installed = new Map<Agent, () => void>()

  const disposeAgent = (agent: Agent): void => {
    const dispose = installed.get(agent)
    if (dispose === undefined) return
    dispose()
    installed.delete(agent)
  }

  ctx.on('agent/created', ({ agent }) => {
    // Re-registering the same name in one scope throws; drop a stale one first.
    disposeAgent(agent)
    installed.set(agent, agent.ctx.effect(() => agent.ctx.systemPrompt.section({
      name: SYSTEM_PROMPT_SECTION_NAME,
      order: SYSTEM_PROMPT_SECTION_ORDER,
      text: SYSTEM_PROMPT_TEXT,
    }), 'fs-watch system prompt section'))
    return undefined
  })

  // The agent's own disposal already unwinds the section; this only releases the
  // map entry so a long-lived plugin does not retain dead agents.
  ctx.on('agent/disposed', ({ agent }) => {
    disposeAgent(agent)
    return undefined
  })

  return () => {
    for (const dispose of installed.values()) dispose()
    installed.clear()
  }
}
