/**
 * Pure model behind the plugin's configuration page: field metadata, value
 * coercion, and the limit control's arithmetic.
 *
 * The page itself only renders; everything decidable lives here so it can be
 * tested without a browser. Values arrive from the Host section as untyped JSON,
 * so `readConfigValues` is also the one place that decides what a missing or
 * malformed field means.
 * @module dsh-fs-watch/client/config-fields
 */

/** The nine setting fields, in the order the page shows them. */
export type FieldKey =
  | 'autoTrackWrite'
  | 'autoTrackRead'
  | 'ruleMode'
  | 'initialRule'
  | 'userRulePanel'
  | 'notifyChanges'
  | 'writeLock'
  | 'trackLimit'
  | 'persistState'

/** Typed view of one section. */
export interface ConfigViewValues {
  readonly autoTrackWrite: boolean
  readonly autoTrackRead: boolean
  readonly ruleMode: 'scan' | 'filter'
  readonly initialRule: string
  readonly userRulePanel: boolean
  readonly notifyChanges: boolean
  readonly writeLock: boolean
  readonly trackLimit: number
  readonly persistState: boolean
}

/** Factory values, used when the Host section has not arrived or omits a field. */
export const CONFIG_DEFAULTS: ConfigViewValues = {
  autoTrackWrite: true,
  autoTrackRead: false,
  ruleMode: 'scan',
  initialRule: '**\n!*.tmp\n!*.temp\n!**/.*/**',
  userRulePanel: true,
  notifyChanges: true,
  writeLock: true,
  trackLimit: 1024,
  persistState: false,
}

/** Smallest and largest tracking cap the page accepts. */
export const TRACK_LIMIT_MIN = 16

/** Largest tracking cap the page accepts. */
export const TRACK_LIMIT_MAX = 4096

/** One setting field's presentation metadata. */
export interface FieldMeta {
  /** Config key written back to the Host. */
  readonly key: FieldKey
  /** Row label. */
  readonly label: string
  /** One gray line under the label: the first sentence of the approved copy. */
  readonly description: string
}

/** One titled group of rows. */
export interface FieldGroup {
  /** Group heading. */
  readonly title: string
  /** Rows in display order. */
  readonly fields: readonly FieldMeta[]
}

/**
 * The page's groups and rows, in the design's order (追踪范围 → 通知与锁定 → 存储).
 *
 * `autoTrackWrite` and `autoTrackRead` share one row, but each keeps its own
 * description row here so the row can render both checkboxes under one label.
 */
export const FIELD_GROUPS: readonly FieldGroup[] = [
  {
    title: '追踪范围',
    fields: [
      { key: 'autoTrackWrite', label: '触发自动追踪的工具', description: '这些工具在调用时，会自动把目标文件纳入追踪。' },
      { key: 'autoTrackRead', label: '', description: '' },
      { key: 'ruleMode', label: '规则模式', description: '扫盘：用 tool 改变规则时和每个请求回合，都扫描工作区。' },
      { key: 'initialRule', label: '初始规则', description: '新建会话时复制给它的追踪规则；不影响已经存在的会话。' },
      { key: 'userRulePanel', label: '用户编辑规则', description: '在工作区注册一个面板，可以编辑规则。' },
    ],
  },
  {
    title: '通知与锁定',
    fields: [
      { key: 'notifyChanges', label: '变更通知', description: '发起请求时注入上下文，携带变化的文件列表。' },
      { key: 'writeLock', label: '写入锁定', description: '追踪的文件变化后，拦截写工具。' },
      { key: 'trackLimit', label: '追踪上限', description: '本会话最多追踪多少个文件（16–4096）。' },
    ],
  },
  {
    title: '存储',
    fields: [
      { key: 'persistState', label: '状态持久化', description: '追踪状态写进本地数据库，关掉会话后仍保留。' },
    ],
  },
]

/** The note pinned beside the initial-rule editor. */
export const INITIAL_RULE_NOTE = '只影响新会话'

/** A boolean field's JSON-safe value. */
function asBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback
}

/**
 * Coerce one Host section into the typed view.
 * @param section - the namespace value as it arrived, or `undefined` before the first read.
 * @returns the typed values; missing or malformed fields fall back to the factory value.
 */
export function readConfigValues(section: Record<string, unknown> | undefined): ConfigViewValues {
  const source = section ?? {}
  return {
    autoTrackWrite: asBoolean(source['autoTrackWrite'], CONFIG_DEFAULTS.autoTrackWrite),
    autoTrackRead: asBoolean(source['autoTrackRead'], CONFIG_DEFAULTS.autoTrackRead),
    ruleMode: source['ruleMode'] === 'filter' ? 'filter' : 'scan',
    initialRule: typeof source['initialRule'] === 'string' ? source['initialRule'] : CONFIG_DEFAULTS.initialRule,
    userRulePanel: asBoolean(source['userRulePanel'], CONFIG_DEFAULTS.userRulePanel),
    notifyChanges: asBoolean(source['notifyChanges'], CONFIG_DEFAULTS.notifyChanges),
    writeLock: asBoolean(source['writeLock'], CONFIG_DEFAULTS.writeLock),
    trackLimit: asLimit(source['trackLimit'], CONFIG_DEFAULTS.trackLimit),
    persistState: asBoolean(source['persistState'], CONFIG_DEFAULTS.persistState),
  }
}

/** Coerce a Host limit to the page's accepted range, without inventing a value. */
function asLimit(value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  const rounded = Math.round(value)
  return Math.min(TRACK_LIMIT_MAX, Math.max(TRACK_LIMIT_MIN, rounded))
}

/**
 * Value the number box should show after the user leaves it.
 *
 * Clamping happens here and nowhere else: typing `1024` must be possible, so the
 * input is left alone while focused and only corrected on blur. An unparsable or
 * empty entry keeps the current value instead of jumping to the factory value —
 * that would look like the input was swallowed.
 * @param text - the raw input text.
 * @param current - the value the control already had.
 * @returns an integer within the accepted range.
 */
export function clampLimitOnBlur(text: string, current: number): number {
  const parsed = Number.parseInt(text.trim(), 10)
  if (!Number.isFinite(parsed)) return asLimit(current, CONFIG_DEFAULTS.trackLimit)
  return Math.min(TRACK_LIMIT_MAX, Math.max(TRACK_LIMIT_MIN, parsed))
}

/** Number of slider positions; the track is logarithmic, not linear in value. */
export const LIMIT_POSITIONS = 1000

/** Natural log of the smallest accepted cap. */
const LOG_MIN = Math.log(TRACK_LIMIT_MIN)

/** Natural log of the largest accepted cap. */
const LOG_MAX = Math.log(TRACK_LIMIT_MAX)

/** Clamp a raw slider position to the track. */
export function clampPosition(position: number): number {
  if (!Number.isFinite(position)) return 0
  return Math.min(LIMIT_POSITIONS, Math.max(0, Math.round(position)))
}

/**
 * Value at one slider position.
 *
 * The track is logarithmic so the middle of the slider is the geometric mean of
 * the bounds (√(16·4096) = 256); a linear track would spend most of its length on
 * values nobody picks.
 * @param position - slider position, clamped to 0–{@link LIMIT_POSITIONS}.
 * @returns an integer within the accepted range.
 */
export function limitFromPosition(position: number): number {
  const p = clampPosition(position)
  const value = Math.exp(LOG_MIN + (LOG_MAX - LOG_MIN) * (p / LIMIT_POSITIONS))
  return Math.min(TRACK_LIMIT_MAX, Math.max(TRACK_LIMIT_MIN, Math.round(value)))
}

/**
 * Slider position for one stored value.
 * @param limit - the stored limit, clamped to the accepted range.
 * @returns the slider position, 0–{@link LIMIT_POSITIONS}.
 */
export function positionFromLimit(limit: number): number {
  const value = Math.min(TRACK_LIMIT_MAX, Math.max(TRACK_LIMIT_MIN, limit))
  return Math.round(((Math.log(value) - LOG_MIN) / (LOG_MAX - LOG_MIN)) * LIMIT_POSITIONS)
}

/** One write operation, shaped for `ConfigPageForm.mutate`. */
export interface SetOperation {
  /** Always `set`: the page never clears a field. */
  readonly op: 'set'
  /** Field path inside the namespace section. */
  readonly path: readonly string[]
  /** JSON value selected by the user. */
  readonly value: unknown
}

/**
 * Build the single-field write for one control change.
 * @param field - the config key.
 * @param value - its new JSON value.
 * @returns the operation to hand to `mutate`.
 */
export function setOperation(field: FieldKey, value: unknown): SetOperation {
  return { op: 'set', path: [field], value }
}

/** The sentence shown under a row whose write was refused. */
export const WRITE_FAILED_TEXT = '保存失败：宿主拒绝了这次修改，已恢复为当前生效值。'

/**
 * Map one write outcome to the row's error line.
 * @param accepted - whether the Host accepted the write.
 * @returns the error sentence, or `undefined` when there is nothing to report.
 */
export function writeErrorText(accepted: boolean): string | undefined {
  return accepted ? undefined : WRITE_FAILED_TEXT
}
