/**
 * 提醒中心的数据模型。
 *
 * 提前量用「月/日/小时/分钟」四个分量表示，**不折算成分钟数**——
 * 「1 个月」不等于 30 天（9/14 提前一个月是 8/14，不是 8/15），
 * 一折算就永久丢掉这个语义。这是旧提醒工具踩过的坑，这里沿用它的做法。
 */

import type { Condition } from './filter'
import { roleRef } from './filter'
import { openStatusCondition } from './presets'

// ---------------------------------------------------------------------------
// 提前量
// ---------------------------------------------------------------------------

export interface Advance {
  month: number
  day: number
  hour: number
  minute: number
}

export const ZERO_ADVANCE: Advance = { month: 0, day: 0, hour: 0, minute: 0 }

/** 常用提前量的快捷选项 */
export const ADVANCE_PRESETS: { label: string; advance: Advance }[] = [
  { label: '准时', advance: { month: 0, day: 0, hour: 0, minute: 0 } },
  { label: '提前 30 分钟', advance: { month: 0, day: 0, hour: 0, minute: 30 } },
  { label: '提前 1 小时', advance: { month: 0, day: 0, hour: 1, minute: 0 } },
  { label: '提前 1 天', advance: { month: 0, day: 1, hour: 0, minute: 0 } },
  { label: '提前 3 天', advance: { month: 0, day: 3, hour: 0, minute: 0 } },
  { label: '提前 1 周', advance: { month: 0, day: 7, hour: 0, minute: 0 } },
  { label: '提前 15 天', advance: { month: 0, day: 15, hour: 0, minute: 0 } },
  { label: '提前 1 个月', advance: { month: 1, day: 0, hour: 0, minute: 0 } }
]

export function isZeroAdvance(a: Advance): boolean {
  return a.month === 0 && a.day === 0 && a.hour === 0 && a.minute === 0
}

export function describeAdvance(a: Advance): string {
  if (isZeroAdvance(a)) return '准时'
  const parts: string[] = []
  if (a.month) parts.push(`${a.month}个月`)
  if (a.day) parts.push(`${a.day}天`)
  if (a.hour) parts.push(`${a.hour}小时`)
  if (a.minute) parts.push(`${a.minute}分钟`)
  return `提前${parts.join('')}`
}

/** 提前量的稳定标识，用于去重记录（同一个提前量不能弹两次） */
export function advanceKey(a: Advance): string {
  return `${a.month}:${a.day}:${a.hour}:${a.minute}`
}

/**
 * 去重排序 + 兜底。
 * 归一化后**至少有一个提前量**，否则这条规则永远不会触发。
 */
export function normalizeAdvances(list: Advance[]): Advance[] {
  const seen = new Set<string>()
  const out: Advance[] = []
  for (const a of list) {
    const k = advanceKey(a)
    if (seen.has(k)) continue
    seen.add(k)
    out.push({
      month: Math.max(0, Math.min(9999, Math.floor(a.month) || 0)),
      day: Math.max(0, Math.min(9999, Math.floor(a.day) || 0)),
      hour: Math.max(0, Math.min(9999, Math.floor(a.hour) || 0)),
      minute: Math.max(0, Math.min(9999, Math.floor(a.minute) || 0))
    })
  }
  if (out.length === 0) out.push({ ...ZERO_ADVANCE })
  // 越早提醒的排前面（月按 30 天估只是为了排序，不影响真实触发时刻）
  const approx = (a: Advance): number => a.month * 43200 + a.day * 1440 + a.hour * 60 + a.minute
  return out.sort((a, b) => approx(b) - approx(a))
}

// ---------------------------------------------------------------------------
// 重复
// ---------------------------------------------------------------------------

export type RepeatKind = 'none' | 'daily' | 'weekly' | 'weekdays' | 'monthly'

export const REPEAT_KINDS: { value: RepeatKind; label: string }[] = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
  { value: 'weekdays', label: '每个工作日（周一至周五）' },
  { value: 'monthly', label: '每月' }
]

export function describeRepeat(kind: RepeatKind): string {
  return REPEAT_KINDS.find((r) => r.value === kind)?.label ?? '不重复'
}

// ---------------------------------------------------------------------------
// 规则
// ---------------------------------------------------------------------------

export interface ReminderRule {
  id: string
  name: string
  enabled: boolean
  /** 只对满足这些条件的隐患生效。空 = 全部隐患都提醒。 */
  conditions: Condition[]
  combinator: 'and' | 'or'
  advances: Advance[]
  repeat: RepeatKind
  /** 最多提醒几次；null = 不限 */
  repeatCount: number | null
  /** 重复到哪天为止（ISO 日期）；null = 不限 */
  repeatUntil: string | null
  /** 手写一条备注，会显示在弹窗里，用来提示"这条规则是干什么的" */
  note?: string
}

// ---------------------------------------------------------------------------
// 设置
// ---------------------------------------------------------------------------

export interface ReminderSettings {
  /** 提醒功能总开关 */
  enabled: boolean
  /** 弹窗时播提示音 */
  sound: boolean
  /** 暂停提醒 */
  paused: boolean

  /** 免打扰时段 */
  dndEnabled: boolean
  /** 'HH:MM'。开始 > 结束 表示跨午夜（如 18:00 → 次日 08:30）。 */
  dndStart: string
  dndEnd: string

  /** 每日汇总 */
  summaryEnabled: boolean
  /** 'HH:MM' */
  summaryTime: string
  /** 上次弹汇总的日期（ISO），保证一天只弹一次 */
  summaryLast: string | null

  /** 桌面小窗 */
  showPet: boolean
}

export function createDefaultReminderSettings(): ReminderSettings {
  return {
    enabled: true,
    sound: true,
    paused: false,
    dndEnabled: false,
    dndStart: '18:00',
    dndEnd: '08:30',
    summaryEnabled: true,
    summaryTime: '08:45',
    summaryLast: null,
    showPet: false
  }
}

// ---------------------------------------------------------------------------
// 运行期状态（和设置分开存，避免配置文件被运行数据撑大）
// ---------------------------------------------------------------------------

export interface SnoozeEntry {
  key: string
  advance: string
  /** 到点再弹的时刻（ISO） */
  fireAt: string
  title: string
}

/**
 * 一条错过的提醒。
 *
 * 错过的不补弹（否则关机一晚再开机，会一口气弹出几百条窗口），
 * 但也**不能就这么消失**——记在这里，在提醒界面上高亮显示，
 * 等用户人工确认过才去掉。
 */
export interface MissedEntry {
  key: string
  /** 对应哪个提前量 */
  advance: string
  advanceLabel: string
  /** 本该弹的时刻（ISO） */
  fireAt: string
  /** 事件发生时刻（ISO） */
  occurrence: string
  title: string
  note: string
  source: string
  /** 记录下来的时刻（ISO） */
  recordedAt: string
}

export interface ReminderState {
  /** 已标记处理的提醒项 key，不再提醒 */
  handled: string[]
  /** 已弹过的记录，用于去重。同一个 (key, advance) 只弹一次。 */
  fired: { key: string; advance: string; at: string }[]
  /** 稍后提醒队列 */
  snoozed: SnoozeEntry[]
  /** 错过、还没人工确认的提醒 */
  missed: MissedEntry[]
}

export function createDefaultReminderState(): ReminderState {
  return { handled: [], fired: [], snoozed: [], missed: [] }
}

/**
 * 内置的提醒规则。
 *
 * 默认这条是「我负责的、还没关闭的隐患」，在整改期限前 1 周 / 1 天 / 当天各提醒一次。
 * 这三个档位覆盖了"提前动手"和"最后一天"两种需要，实际用下来够用；
 * 用户可以在界面上增减。
 */
export function createDefaultReminderRules(): ReminderRule[] {
  return [
    {
      id: 'reminder-scope-open',
      name: '我负责的隐患到期提醒',
      enabled: true,
      note: '只提醒「我负责的整改部门」范围内、且问题还没关闭的隐患。范围在设置中心里调整。',
      combinator: 'and',
      conditions: [
        { id: 'c1', kind: 'inScope', column: roleRef('rectifyDept'), scopeField: 'rectifyDepts' },
        openStatusCondition('c2')
      ],
      advances: [
        { month: 0, day: 7, hour: 0, minute: 0 },
        { month: 0, day: 1, hour: 0, minute: 0 },
        { month: 0, day: 0, hour: 0, minute: 0 }
      ],
      repeat: 'none',
      repeatCount: null,
      repeatUntil: null
    }
  ]
}

// ---------------------------------------------------------------------------
// 运行期的提醒项
// ---------------------------------------------------------------------------

/** 一条待提醒的事项。从隐患数据按规则生成，不落库。 */
export interface ReminderItem {
  /** 稳定标识：工作表名 + 行号，数据重导后仍能对上 */
  key: string
  /** 标题，取问题描述 */
  title: string
  /** 备注，取整改人 */
  note: string
  /** 事件时间（整改期限），ISO */
  anchor: string
  /** 来源描述，如「问题跟踪 sheet1 第 12 行」 */
  source: string
  /** 打上来的补充字段，弹窗和清单里展示 */
  extra: { label: string; value: string }[]
}

/** 弹窗要展示的一条提醒 */
export interface DueReminder {
  key: string
  advance: string
  /** 提前量的中文说明，如「提前 3 天」 */
  advanceLabel: string
  title: string
  note: string
  /** 事件时间 */
  anchor: string
  source: string
  extra: { label: string; value: string }[]
  /** 距事件时间还有多少天，用于"已过期 N 天"这类文案 */
  daysLeft: number
}

/** 提醒清单里的一行 */
export interface ReminderRow {
  key: string
  title: string
  note: string
  /** 整改期限 */
  anchor: string
  source: string
  extra: { label: string; value: string }[]
  /** 距整改期限还有几天（负数 = 已过期） */
  daysLeft: number
  /** 下一次会弹的时刻；没有则为 null（不重复且已错过） */
  nextFireAt: string | null
  nextAdvanceLabel: string | null
  /**
   * 漏掉过、还没人工确认的提醒。
   * 有内容时这一行要在界面上高亮，用户确认后清空。
   */
  missed: { advance: string; advanceLabel: string; fireAt: string }[]
  handled: boolean
}

export interface SummaryPayload {
  /** 今天有多少条 */
  todayCount: number
  /** 未来 7 天有多少条 */
  weekCount: number
  /** 今天的具体条目（最多列几条） */
  todayItems: { time: string; title: string }[]
  /** 今天一条都没有 */
  empty: boolean
}

/** 提醒清单的统计 */
export interface ReminderOverview {
  /** 待提醒的隐患总数 */
  total: number
  /** 其中已错过的条数（有未确认的 missed） */
  missedCount: number
  /** 今天整改期限到期的 */
  dueToday: number
  /** 已经过期还没关闭的 */
  overdue: number
  /** 提醒功能是否开着 */
  enabled: boolean
  /** 是否处于暂停 */
  paused: boolean
  /** 是否在免打扰时段内 */
  inDnd: boolean
  /** 数据源是否已导入 */
  hasData: boolean
}

/** 弹窗窗口要显示什么。主进程按 id 存一份，弹窗渲染进程按 id 取。 */
export interface PopupPayload {
  kind: 'single' | 'batch' | 'summary'
  reminders?: DueReminder[]
  summary?: SummaryPayload
}
