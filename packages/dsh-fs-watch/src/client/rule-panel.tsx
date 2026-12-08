/**
 * The rule editor tab body.
 *
 * One editor, one always-visible syntax reminder, one status line. It shows no
 * counts, no tracked paths and no unread state: those are scan products, and the
 * panel must not imply knowledge the plugin does not have yet.
 *
 * Saving is deferred on blur: the editor keeps its own draft, and half a second
 * after the caret leaves it the draft is written. The status line always says
 * what happened last, so a failed write cannot be mistaken for a saved one.
 * @module dsh-fs-watch/client/rule-panel
 */

import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { RuleRemoteFace } from './remote-face'
import { withoutMuteRule } from '../shared/mute'

/** Stable slot identity shared by the tab body and its title. */
export const RULE_PANEL_ID = 'fs-watch-rule'

/** Delay between losing focus and writing, in milliseconds. */
const SAVE_DELAY_MS = 500

/** What the status line says. */
type Status =
  | { readonly kind: 'idle' }
  | { readonly kind: 'saving' }
  | { readonly kind: 'saved'; readonly at: number }
  | { readonly kind: 'error'; readonly message: string }

/** Props the slot injects. */
export interface RulePanelProps {
  /** Session whose rule file is edited. */
  readonly sessionId: string
  /** The two Remote endpoints. */
  readonly remote: RuleRemoteFace
}

/** `HH:mm` in local time. */
function clock(epochMs: number): string {
  const date = new Date(epochMs)
  const pad = (value: number): string => (value < 10 ? `0${value}` : String(value))
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** The three syntax lines under the editor; static copy, always visible. */
const SYNTAX_HINTS: readonly string[] = [
  '** 匹配任意层级',
  '! 排除；越靠后越优先',
  '/ 只匹配目录',
]

/**
 * Rule editor for the current session.
 * @param props - session identity and the Remote face.
 * @returns the tab body.
 */
export function RulePanel({ sessionId, remote }: RulePanelProps): JSX.Element {
  const [rules, setRules] = useState('')
  const [muted, setMuted] = useState(false)
  const [status, setStatus] = useState<Status>({ kind: 'idle' })
  const [loaded, setLoaded] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const disposed = useRef(false)

  const describe = (error: { readonly code: string; readonly message: string }): string =>
    `${error.code}: ${error.message}`

  const save = useCallback(async (next: string): Promise<void> => {
    setStatus({ kind: 'saving' })
    const result = await remote.setRule(sessionId, next)
    if (disposed.current) return
    if (!result.ok) {
      setStatus({ kind: 'error', message: describe(result.error) })
      return
    }
    setRules(result.value.rules)
    setMuted(mutedFromText(result.value.rules))
    setStatus({ kind: 'saved', at: Date.now() })
  }, [remote, sessionId])

  useEffect(() => {
    disposed.current = false
    let cancelled = false
    void remote.getRule(sessionId).then((result) => {
      if (cancelled) return
      if (result.ok) {
        setRules(result.value.rules)
        setMuted(result.value.muted)
        setStatus({ kind: 'idle' })
      } else {
        setStatus({ kind: 'error', message: describe(result.error) })
      }
      setLoaded(true)
    })
    return () => {
      cancelled = true
      disposed.current = true
      if (timer.current !== undefined) clearTimeout(timer.current)
    }
  }, [remote, sessionId])

  const scheduleSave = (): void => {
    if (timer.current !== undefined) clearTimeout(timer.current)
    timer.current = setTimeout(() => {
      timer.current = undefined
      void save(rules)
    }, SAVE_DELAY_MS)
  }

  const recover = (): void => {
    const restored = withoutMuteRule(rules)
    setRules(restored)
    setMuted(false)
    void save(restored)
  }

  return (
    <div style={panelStyle}>
      <div style={headerStyle}>追踪规则</div>
      <textarea
        value={rules}
        onChange={event => { setRules(event.target.value) }}
        onBlur={scheduleSave}
        spellCheck={false}
        disabled={!loaded}
        style={editorStyle}
        aria-label="追踪规则"
      />
      <div style={hintStyle}>
        {SYNTAX_HINTS.map(line => <div key={line}>{line}</div>)}
      </div>
      <div style={muted ? statusMutedStyle : statusStyle} role="status">
        <span>{statusText(status)}</span>
        {muted
          ? <button type="button" onClick={recover} style={buttonStyle}>删掉并恢复</button>
          : null}
      </div>
    </div>
  )
}

/** The tab chip label. Registered into `sidebar.right.pane.tab.title`. */
export function RuleTitle(): JSX.Element {
  return <span>追踪规则</span>
}

/** Which text the status line shows. */
function statusText(status: Status): string {
  switch (status.kind) {
    case 'idle': return '编辑后失焦自动保存 · 保存后下一回合生效'
    case 'saving': return '保存中…'
    case 'saved': return `已保存 ${clock(status.at)} · 保存后下一回合生效`
    case 'error': return `保存失败：${status.message}`
  }
}

/** Whether the last significant line of a rule text is the mute rule. */
function mutedFromText(text: string): boolean {
  return text.split('\n').map(line => line.trim()).filter(line => line.length > 0).at(-1) === '!**'
}

/** The panel fills the tab body and stacks its three regions. */
const panelStyle: CSSProperties = {
  display: 'flex', flexDirection: 'column', gap: 8, height: '100%', minHeight: 0, padding: 8,
}
const headerStyle: CSSProperties = { fontSize: 13, fontWeight: 600 }
const editorStyle: CSSProperties = {
  flex: '1 1 auto', minHeight: 120, resize: 'none', width: '100%', boxSizing: 'border-box',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12, lineHeight: 1.5,
  padding: 8, borderRadius: 4, border: '1px solid rgba(128, 128, 128, 0.4)',
  background: 'transparent', color: 'inherit',
}
const hintStyle: CSSProperties = { fontSize: 11, opacity: 0.7 }
const statusStyle: CSSProperties = {
  fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8,
}
const statusMutedStyle: CSSProperties = { ...statusStyle, color: '#d64545' }
const buttonStyle: CSSProperties = {
  fontSize: 11, padding: '2px 8px', borderRadius: 4, border: '1px solid currentColor',
  background: 'transparent', color: 'inherit', cursor: 'pointer',
}
