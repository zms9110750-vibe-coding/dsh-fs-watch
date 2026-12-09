/**
 * The plugin's configuration page: nine settings in three groups.
 *
 * Rendered into the plugin detail page's `plugins.row.config` seat, so the page
 * supplies the Host-backed form (`view`/`form` owner props) and this component
 * only draws rows and issues single-field writes. There is no save button:
 * switches, radios, and the slider write immediately; the rule editor and the
 * limit box commit on blur, because writing on every keystroke would either
 * fight the caret or send values the user is still typing.
 *
 * The `summary` view is the row's one-liner on the Plugins list; it must stay a
 * single line of text and never render controls.
 * @module dsh-fs-watch/client/config-view
 */

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties } from 'react'
import type { PluginConfigViewProps } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ConfigForm, ConfigFormSnapshot } from '@deepseek-ai/dsh-client-ui-settings/client'
import type { ConfigPageForm } from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import {
  CONFIG_DEFAULTS,
  FIELD_GROUPS,
  INITIAL_RULE_NOTE,
  LIMIT_POSITIONS,
  TRACK_LIMIT_MAX,
  TRACK_LIMIT_MIN,
  readConfigValues,
  setOperation,
  WRITE_FAILED_TEXT,
  writeErrorText,
} from './config-fields'
import type { FieldKey } from './config-fields'
import { SerialCommitQueue } from './commit-queue'
import { initialLimitState, limitReducer } from './limit-state'
import type { LimitCommit, LimitEvent, LimitState } from './limit-state'

/** The bundle package name, which is the bundle page's configuration seat key. */
export const BUNDLE_ROW_ID = 'dsh-fs-watch'

/**
 * Slot key of the row's configuration seat: the bundle package name plus the row
 * id its patch declares.
 *
 * Confirmed on a live page: the response was reached from the bundle page's
 * 「配置 文件监听」control, and the page addressed the seat by this key.
 */
export const CONFIG_VIEW_KEY = 'dsh-fs-watch#fs-watch'

/**
 * Candidate settings namespace ids for this plugin's Config.
 *
 * `dsh-settings` records a namespace as the profile entry id
 * (`dsh-settings/src/index.ts:315`), and our patch row id is `fs-watch`; the
 * Plugins page also looks the form up by row id (`PluginManagerPage.tsx:1801`).
 * Both ids are watched, and the served one is used.
 */
export const CONFIG_SETTINGS_NAMESPACE = 'dsh-fs-watch#fs-watch'

/** Fallback namespace id: the profile entry id our patch declares. */
export const CONFIG_SETTINGS_ENTRY_ID = 'fs-watch'

/** The row's one-liner. */
const SUMMARY_TEXT = '追踪工作区文件变动，变更时通知并锁定写入。'

/** One row's error line. */
type Errors = Partial<Record<FieldKey, string>>

/**
 * Props of the shared view.
 *
 * The row seat supplies `form` as owner props. The bundle page's seat passes no
 * form, so the same component also accepts a `controller` the plugin created from
 * `ctx.configForms`, and derives the same `{ state, mutate }` shape from it.
 */
export type ConfigViewProps = PluginConfigViewProps & {
  /** Form controller the plugin owns, used when the seat passes no props form. */
  readonly controller?: ConfigForm<Record<string, unknown>>
}

/** Snapshot used before the controller's first answer. */
const LOADING_SNAPSHOT: ConfigFormSnapshot<Record<string, unknown>> = {
  status: 'loading',
  value: undefined,
  base: undefined,
  user: undefined,
  revision: undefined,
  writable: false,
}

/**
 * Resolve the form either seat needs.
 *
 * Hooks live here, so the component renders `ConfigViewPage` (which calls this)
 * only in page mode; the summary branch returns before any hook runs.
 * @param props - seat props plus the optional owned controller.
 * @returns the form to render, or `undefined` when neither source is available.
 */
function useSeatForm(props: ConfigViewProps): ConfigPageForm | undefined {
  const controller = props.controller
  const subscribe = useMemo(
    () => (listener: () => void) => controller?.subscribe(listener) ?? (() => {}),
    [controller],
  )
  const getSnapshot = useMemo(
    () => () => controller?.getSnapshot(),
    [controller],
  )
  const snapshot = useSyncExternalStore(subscribe, getSnapshot)
  if (props.form !== undefined) return props.form
  if (controller === undefined) return undefined
  return {
    state: snapshot ?? LOADING_SNAPSHOT,
    mutate: (ops, revision) => controller.mutate(ops, revision),
  }
}

/**
 * The configuration page.
 * @param props - the seat's view selector, its form, and the optional owned controller.
 * @returns the page, or the row's one-liner in summary mode.
 */
export function ConfigView(props: ConfigViewProps): JSX.Element {
  if (props.view === 'summary') return <span>{SUMMARY_TEXT}</span>
  return <ConfigViewPage {...props} />
}

/** Page-mode entry: owns the hook so summary mode never calls one. */
function ConfigViewPage(props: ConfigViewProps): JSX.Element {
  const form = useSeatForm(props)
  if (form === undefined) {
    return <div style={noticeStyle}>配置不可用：宿主没有提供本插件的设置命名空间。</div>
  }
  return <ConfigViewBody form={form} />
}

/** The page body, once a form is available. */
function ConfigViewBody({ form }: { readonly form: NonNullable<PluginConfigViewProps['form']> }): JSX.Element {
  const values = readConfigValues(form.state.value)
  const [errors, setErrors] = useState<Errors>({})
  const [ruleDraft, setRuleDraft] = useState<string | undefined>(undefined)

  /** Write the limit field; the control's reducer owns the failure text. */
  const submitLimit = (value: number): Promise<boolean> =>
    form.mutate([setOperation('trackLimit', value)])
      .then((accepted: boolean) => accepted)
      .catch(() => false)

  /** Write one field and remember the row's failure, if any. */
  const write = (field: FieldKey, value: unknown): void => {
    void form.mutate([setOperation(field, value)])
      .then((accepted: boolean) => {
        setErrors(previous => ({ ...previous, [field]: writeErrorText(accepted) }))
      })
      .catch(() => {
        setErrors(previous => ({ ...previous, [field]: writeErrorText(false) }))
      })
  }

  /** The gray line under a name, plus a red line when the last write failed. */
  const footnote = (field: FieldKey, description: string): JSX.Element => (
    <div>
      {description.length > 0 ? <div style={descriptionStyle}>{description}</div> : null}
      {errors[field] === undefined ? null : <div style={errorStyle}>{errors[field]}</div>}
    </div>
  )

  const ruleText = ruleDraft ?? values.initialRule

  return (
    <div style={pageStyle}>
      {FIELD_GROUPS.map((group, index) => (
        <section key={group.title} style={groupStyle}>
          {index > 0 ? <div style={dividerStyle} /> : null}
          <h3 style={groupTitleStyle}>{group.title}</h3>
          {group.fields.map(field => {
            // The read-tracking checkbox is drawn inside the write-tracking row.
            if (field.key === 'autoTrackRead') return null
            switch (field.key) {
              case 'autoTrackWrite':
                return (
                  <div key={field.key} style={rowStyle}>
                    <div style={labelColumnStyle}>
                      <div style={labelStyle}>{field.label}</div>
                      {footnote(field.key, field.description)}
                      {footnote('autoTrackRead', '')}
                    </div>
                    <div style={controlRowStyle}>
                      <label style={inlineControlStyle}>
                        <input
                          type="checkbox"
                          checked={values.autoTrackWrite}
                          onChange={event => { write('autoTrackWrite', event.target.checked) }}
                        />
                        写工具
                      </label>
                      <label style={inlineControlStyle}>
                        <input
                          type="checkbox"
                          checked={values.autoTrackRead}
                          onChange={event => { write('autoTrackRead', event.target.checked) }}
                        />
                        读工具
                      </label>
                    </div>
                  </div>
                )
              case 'ruleMode':
                return (
                  <div key={field.key} style={rowStyle}>
                    <div style={labelColumnStyle}>
                      <div style={labelStyle}>{field.label}</div>
                      {footnote(field.key, field.description)}
                    </div>
                    <div style={controlRowStyle}>
                      {(['scan', 'filter'] as const).map(mode => (
                        <label key={mode} style={inlineControlStyle}>
                          <input
                            type="radio"
                            name="fs-watch-rule-mode"
                            checked={values.ruleMode === mode}
                            onChange={() => { write('ruleMode', mode) }}
                          />
                          {mode === 'scan' ? '扫盘' : '筛选'}
                        </label>
                      ))}
                    </div>
                  </div>
                )
              case 'initialRule':
                return (
                  <div key={field.key} style={stackStyle}>
                    <div style={labelColumnStyle}>
                      <div style={labelStyle}>
                        {field.label}
                        <span style={noteStyle}>{INITIAL_RULE_NOTE}</span>
                      </div>
                      {footnote(field.key, field.description)}
                    </div>
                    <textarea
                      value={ruleText}
                      spellCheck={false}
                      onChange={event => { setRuleDraft(event.target.value) }}
                      onBlur={() => {
                        const draft = ruleDraft
                        setRuleDraft(undefined)
                        if (draft !== undefined && draft !== values.initialRule) write('initialRule', draft)
                      }}
                      style={textareaStyle}
                      aria-label={field.label}
                    />
                  </div>
                )
              case 'trackLimit':
                return (
                  <div key={field.key} style={stackStyle}>
                    <div style={labelColumnStyle}>
                      <div style={labelStyle}>{field.label}</div>
                      {footnote(field.key, field.description)}
                    </div>
                    <div style={controlRowStyle}>
                      <LimitControl label={field.label} value={values.trackLimit} submit={submitLimit} />
                    </div>
                  </div>
                )
              default:
                return (
                  <div key={field.key} style={rowStyle}>
                    <div style={labelColumnStyle}>
                      <div style={labelStyle}>{field.label}</div>
                      {footnote(field.key, field.description)}
                    </div>
                    <label style={inlineControlStyle}>
                      <input
                        type="checkbox"
                        role="switch"
                        checked={values[field.key] as boolean}
                        onChange={event => { write(field.key, event.target.checked) }}
                      />
                      {values[field.key] === true ? '开' : '关'}
                    </label>
                  </div>
                )
            }
          })}
        </section>
      ))}
    </div>
  )
}

/**
 * Slider and number box for the tracking cap.
 *
 * The range input reports every pixel of a drag, so a write per report would
 * queue dozens of Host mutations and stall the page. While the user moves it this
 * control keeps its own position and sends nothing; the release (pointer up, key
 * up, or blur as the fallback) commits once through a serialized queue, so a fast
 * drag still lands on the value the user stopped at.
 */
function LimitControl({ label, value, submit }: {
  readonly label: string
  readonly value: number
  readonly submit: (next: number) => Promise<boolean>
}): JSX.Element {
  const [state, setState] = useState<LimitState>(() => initialLimitState(value))
  const [text, setText] = useState<string | undefined>(undefined)
  const queue = useRef<SerialCommitQueue<LimitCommit> | null>(null)
  queue.current ??= new SerialCommitQueue<LimitCommit>((entry) =>
    submit(entry.next).then((accepted) => {
      setState((previous) => {
        if (!accepted) return limitReducer(previous, { type: 'commitRejected', error: WRITE_FAILED_TEXT }).state
        // A newer edit is already queued behind this write: keep it authoritative
        // and leave the field pending, so its own commit settles later.
        if (previous.value !== entry.next) return previous
        return limitReducer(previous, { type: 'commitSuccess' }).state
      })
    }))

  /** Feed one event to the reducer and hand any commit it raises to the queue. */
  const dispatch = (event: LimitEvent): void => {
    const transition = limitReducer(state, event)
    if (transition.commit !== undefined) queue.current?.push(transition.commit)
    setState(transition.state)
  }

  // Host snapshots are offered to the reducer, which ignores them while pending.
  useEffect(() => {
    dispatch({ type: 'remoteSnapshot', value })
  }, [value])

  return (
    <div style={limitColumnStyle}>
      <div style={controlRowStyle}>
        <input
          type="range"
          min={0}
          max={LIMIT_POSITIONS}
          step={1}
          value={state.position}
          onChange={(event) => {
            // Local only: the reducer stores the position and derives the value;
            // nothing is written until release.
            dispatch({ type: 'sliderInput', position: Number(event.target.value) })
          }}
          onPointerUp={() => dispatch({ type: 'sliderCommit' })}
          onKeyUp={() => dispatch({ type: 'sliderCommit' })}
          onBlur={() => dispatch({ type: 'sliderCommit' })}
          style={sliderStyle}
          aria-label={`${label}滑动条`}
        />
        <input
          type="number"
          min={TRACK_LIMIT_MIN}
          max={TRACK_LIMIT_MAX}
          step={1}
          value={text ?? String(state.value)}
          onChange={(event) => {
            setText(event.target.value)
            dispatch({ type: 'numberInput', raw: event.target.value })
          }}
          onBlur={() => {
            setText(undefined)
            dispatch({ type: 'numberCommit' })
          }}
          style={numberStyle}
          aria-label={label}
        />
      </div>
      {state.error === null ? null : <div style={errorStyle}>{state.error}</div>}
    </div>
  )
}
/** Page stack. */
const pageStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 12, padding: '4px 0' }
/** One titled group. */
const groupStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 10 }
/** Hairline above a group's heading. */
const dividerStyle: CSSProperties = { borderTop: '1px solid currentColor', opacity: 0.25, marginBottom: 4 }
/** Group heading. */
const groupTitleStyle: CSSProperties = { margin: 0, fontSize: 13, fontWeight: 600 }
/** Name left, control right. */
const rowStyle: CSSProperties = {
  display: 'flex', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12,
}
/** Name above a full-width control. */
const stackStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 6 }
/** The name and its gray line. */
const labelColumnStyle: CSSProperties = { display: 'flex', flexDirection: 'column', gap: 2, flex: '1 1 auto', minWidth: 0 }
/** Control group, right-aligned. */
const controlRowStyle: CSSProperties = { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: 10, flex: '0 0 auto' }
/** One checkbox or radio with its word. */
const inlineControlStyle: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }
/** Row name. */
const labelStyle: CSSProperties = { fontSize: 12, fontWeight: 500 }
/** Gray explanation line. */
const descriptionStyle: CSSProperties = { fontSize: 11, opacity: 0.7 }
/** Red failure line, in place of a dialog. */
const errorStyle: CSSProperties = { fontSize: 11, color: '#d64545' }
/** The always-visible note beside the rule label. */
const noteStyle: CSSProperties = { fontSize: 11, opacity: 0.7, marginLeft: 8, fontWeight: 400 }
/** Multi-line rule editor. */
const textareaStyle: CSSProperties = {
  width: '100%', boxSizing: 'border-box', minHeight: 96, resize: 'vertical',
  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 12, lineHeight: 1.5,
  padding: 8, borderRadius: 4, border: '1px solid rgba(128, 128, 128, 0.4)', background: 'transparent', color: 'inherit',
}
/** Slider + number box stacked with their failure line. */
const limitColumnStyle: CSSProperties = { display: 'flex', flexDirection: 'column', alignItems: 'stretch', gap: 2, flex: '1 1 auto', minWidth: 0 }
/** Slider takes the remaining width. */
const sliderStyle: CSSProperties = { flex: '1 1 auto', minWidth: 0 }
/** Number box keeps the value readable without a fixed pixel width. */
const numberStyle: CSSProperties = {
  flex: '0 0 auto', width: '5.5em', boxSizing: 'border-box', fontSize: 12, padding: '2px 4px', borderRadius: 4,
  border: '1px solid rgba(128, 128, 128, 0.4)', background: 'transparent', color: 'inherit',
}
/** Fallback line when the Host serves no form for this row. */
const noticeStyle: CSSProperties = { fontSize: 12, opacity: 0.7 }
