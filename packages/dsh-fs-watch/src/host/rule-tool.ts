/**
 * `fs_watch_rule`: the only tool this plugin shows the model.
 *
 * The model needs exactly one capability — read the current session's rules and
 * replace them. Adding and removing tracked paths stays a service call for other
 * plugins, so there is no second tool to misuse.
 *
 * The match count is a placeholder: it becomes meaningful once the scan loop
 * exists, and until then it is reported as `-1` rather than a made-up number.
 * @module dsh-fs-watch/host/rule-tool
 */

import type { Context } from '@deepseek-ai/cordis'
import { ToolArgsError, defineTool } from '@deepseek-ai/dsh-tools'

/** Reported while the scan loop does not exist yet. */
export const MATCHED_UNAVAILABLE = -1

/** Rule file access the tool needs, injected so the tool stays testable. */
export interface RuleToolDeps {
  /**
   * Read one session's rule text.
   * @param sessionId - owning session id.
   * @returns the rule text.
   */
  readRules(sessionId: string): Promise<string>
  /**
   * Replace one session's rule text.
   * @param sessionId - owning session id.
   * @param ruleText - complete new rule text.
   */
  writeRules(sessionId: string, ruleText: string): Promise<void>
}

/**
 * Register `fs_watch_rule`.
 * @param ctx - plugin context; the registration is an effect owned by it.
 * @param deps - rule file access.
 * @returns the Cordis effect disposer.
 */
export function registerRuleTool(ctx: Context, deps: RuleToolDeps): () => void {
  return ctx.tools.register(defineTool({
    name: 'fs_watch_rule',
    description: '查看或修改本会话的追踪规则。规则写法与 .gitignore 相同。',
    parameters: {
      action: {
        type: 'string',
        enum: ['get', 'set'],
        required: true,
        description: 'get 读取当前规则；set 用 rules 覆盖当前规则。',
      },
      rules: {
        type: 'string',
        description: 'set 时的完整规则文本。',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          rules: { type: 'string', required: true, description: '当前规则文本。' },
          matched: { type: 'integer', required: true, description: '按当前规则命中的文件数；-1 表示暂不可用。' },
        },
      },
      render: (_args, value) => [{
        type: 'text',
        text: value.matched >= 0
          ? `${value.rules}\n\n命中的文件数：${value.matched}`
          : value.rules,
      }],
    },
    async execute(args, exec) {
      const sessionId = exec.agent?.id
      if (sessionId === undefined) {
        throw new Error('fs_watch_rule requires an agent session')
      }
      const id = String(sessionId)
      if (args.action === 'set') {
        const rules = args.rules
        if (rules === undefined) throw new ToolArgsError(['rules is required when action is set'])
        await deps.writeRules(id, rules)
        return { rules: await deps.readRules(id), matched: MATCHED_UNAVAILABLE }
      }
      return { rules: await deps.readRules(id), matched: MATCHED_UNAVAILABLE }
    },
  }))
}
