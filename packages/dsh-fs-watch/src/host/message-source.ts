/**
 * The message source this plugin's injected notices carry.
 *
 * Injection is a durable user-role message, so it must be attributable: a reader
 * of the transcript has to see that the plugin produced it, not the user. The
 * harness keeps message sources as a merge-extensible map (`MessageSourceMap` in
 * `@deepseek-ai/dsh-llm`), and augmenting that module is the documented way a
 * plugin adds its own kind — the skill registry does the same for
 * `skill-invocation`.
 *
 * No `form` is declared: the harness default (opaque context) is what the design
 * asks for, and a `notice` form would additionally require a one-line summary.
 * @module dsh-fs-watch/host/message-source
 */

import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, UserMessage } from '@deepseek-ai/dsh-llm'

/** This plugin's message source kind. */
export const FS_WATCH_SOURCE = 'fs-watch'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Context this plugin injected about its own observation of the workspace. */
    'fs-watch': { kind: 'fs-watch' }
  }
}

/**
 * Build the user-role message that carries one injected notice.
 * @param text - the complete model-facing text.
 * @returns an identified, frozen user message attributed to this plugin.
 */
export function fsWatchMessage(text: string): UserMessage {
  const content: ContentBlock[] = [{ type: 'text', text }]
  return createUserMessage({ content, source: { kind: FS_WATCH_SOURCE } })
}
