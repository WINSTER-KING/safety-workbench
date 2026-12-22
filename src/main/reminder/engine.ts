import type {
  Advance,
  DueReminder,
  ReminderItem,
  ReminderOverview,
  ReminderRow
} from '../../shared/reminder'
import { advanceKey, describeAdvance } from '../../shared/reminder'
import { getCachedConfig, patchConfig } from '../store'
import * as data from '../data/session'
import { buildMatches } from './items'
import { daysUntil, nextFire } from './schedule'
import { addSnooze, isFired, loadState, markFired, recordMissed, takeDueSnoozes } from './state'

/**
 * 提醒调度器。
 *
 * 每秒检查一次「到点了没」。排期是预先算好、按时间排好序的队列，
 * 所以每次 tick 只看向队列头部，开销和数据量无关——
 * 旧提醒工具早期版本每 tick 扫全表，十万条时一次要 156ms，界面直接卡死。
 */

const TICK_MS = 1000
/**
 * 宽限窗口。算排期时把「现在」往前回看这么久，
 * 这样正好落在当前这一秒的提醒不会因为在算的过程中过去了几毫秒被判成过期。
 */
const GRACE_MS = 120_000
/**
 * 同一次 tick 到点超过这个数就折叠成一条汇总弹窗。
 *
 * 定成 1：**只要同时到点两条以上就合成一个弹窗**，不再一条一个小窗。
 * 用户明确要求过——同一分钟到期的隐患本来就是同一批事，
 * 弹一摞小窗既占屏幕又得一个个关。
 */
const FANOUT_LIMIT = 1
/** 每 tick 最多处理多少条，避免一次涌进来几百条把界面淹了 */
const DUE_LIMIT = 50
/** 免打扰结束、每日汇总这类事情的检查间隔 */
const WATCHDOG_MS = 30_000

interface ScheduledFire {
  fireAt: number
  key: string
  ruleId: string
  advance: Advance
  occurrence: string
  item: ReminderItem
}

let schedule: ScheduledFire[] = []
let tickTimer: NodeJS.Timeout | null = null
let watchdogTimer: NodeJS.Timeout | null = null
let lastWatchdog = 0

/** 免打扰期间攒下来的提醒，时段结束后合并补发 */
let buffered: ScheduledFire[] = []

// ---------------------------------------------------------------------------
// 对外事件
// ---------------------------------------------------------------------------

export interface ReminderEvents {
  /** 到点了要弹窗。多条时由弹窗模块自己决定是否折叠 */
  onDue: (reminders: DueReminder[], fanout: boolean) => void
  /** 每日汇总 */
  onSummary: (text: SummaryPayload) => void
  /** 桌面小窗刷新 */
  onPetRefresh: () => void
}

let events: ReminderEvents | null = null

export function setEvents(e: ReminderEvents): void {
  events = e
}

// ---------------------------------------------------------------------------
// 排期
// ---------------------------------------------------------------------------

function toDue(fire: ScheduledFire, now: Date): DueReminder {
  const anchor = new Date(fire.occurrence)
  return {
    key: fire.key,
    advance: advanceKey(fire.advance),
    advanceLabel: describeAdvance(fire.advance),
    title: fire.item.title,
    note: fire.item.note,
    anchor: fire.occurrence,
    source: fire.item.source,
    extra: fire.item.extra,
    daysLeft: daysUntil(anchor, now)
  }
}

/**
 * 重建排期队列。
 * 数据变了、规则改了、处理了某条提醒之后都要重建。
 */
export async function rebuild(): Promise<void> {
  const cfg = getCachedConfig()
  const settings = cfg.reminderSettings
  schedule = []
  buffered = []

  // 回看宽限窗口再算，正好落在这一秒的不会被判过期
  const now = new Date()
  const ref = new Date(now.getTime() - GRACE_MS)
  const state = await loadState()

  const matches = await buildMatches()
  for (const m of matches) {
    for (const item of m.items) {
      for (const advance of m.rule.advances) {
        const advKey = advanceKey(advance)
        if (isFired(state, item.key, advKey)) continue
        const f = nextFire(
          new Date(item.anchor),
          [advance],
          m.rule.repeat,
          m.rule.repeatCount,
          parseUntil(m.rule.repeatUntil),
          ref
        )
        if (!f) continue
        schedule.push({
          fireAt: f.fireAt.getTime(),
          key: item.key,
          ruleId: m.rule.id,
          advance,
          occurrence: f.occurrence.toISOString(),
          item
        })
      }
    }
  }

  schedule.sort((a, b) => a.fireAt - b.fireAt)
  console.log(
    `[提醒] 排期重建完成：${schedule.length} 个待触发点` +
      `（数据 ${matches.reduce((n, m) => n + m.items.length, 0)} 条，规则 ${matches.length} 条）` +
      (settings.enabled ? '' : '，提醒功能当前已关闭')
  )
}

function parseUntil(s: string | null): Date | null {
  if (!s) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t)
}

// ---------------------------------------------------------------------------
// 免打扰
// ---------------------------------------------------------------------------

function minutesOfDay(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** 现在是否处在免打扰时段。开始 > 结束时表示跨午夜。 */
export function inDnd(now: Date): boolean {
  const cfg = getCachedConfig().reminderSettings
  if (!cfg.dndEnabled) return false
  const cur = now.getHours() * 60 + now.getMinutes()
  const start = minutesOfDay(cfg.dndStart)
  const end = minutesOfDay(cfg.dndEnd)
  if (start === end) return false
  // 跨午夜：18:00 → 次日 08:30
  if (start > end) return cur >= start || cur < end
  return cur >= start && cur < end
}

// ---------------------------------------------------------------------------
// tick
// ---------------------------------------------------------------------------

function emit(reminders: ScheduledFire[], now: Date): void {
  if (!events || reminders.length === 0) return
  const due = reminders.map((f) => toDue(f, now))
  events.onDue(due, due.length > FANOUT_LIMIT)
}

async function processDue(now: Date): Promise<void> {
  const settings = getCachedConfig().reminderSettings
  const due: ScheduledFire[] = []
  const stale: ScheduledFire[] = []

  // 队列按时间升序，从头部取就行
  while (schedule.length > 0) {
    const head = schedule[0]
    if (head.fireAt > now.getTime()) break
    schedule.shift()
    // 错过太久的不补发：关机一晚再开机，会一口气弹出几百条。
    // 直接当作已经处理过，把排期推进到下一个未来时刻。
    if (head.fireAt < now.getTime() - GRACE_MS) stale.push(head)
    else if (due.length < DUE_LIMIT) due.push(head)
    else stale.push(head)
  }

  // 陈旧的也要标记已弹，否则每次 tick 都会被重新推到队列里。
  // 同时记一条"错过"，好在界面上高亮出来让用户人工确认——
  // 不补弹是为了防止开机弹几百条，但也不能让它们就这么无声消失。
  for (const f of stale) {
    await markFired(f.key, advanceKey(f.advance))
    await recordMissed({
      key: f.key,
      advance: advanceKey(f.advance),
      advanceLabel: describeAdvance(f.advance),
      fireAt: new Date(f.fireAt).toISOString(),
      occurrence: f.occurrence,
      title: f.item.title,
      note: f.item.note,
      source: f.item.source,
      recordedAt: now.toISOString()
    })
    await pushNext(f, now)
  }
  if (stale.length > 0) {
    console.log(`[提醒] 错过 ${stale.length} 条（超过宽限窗口，不补弹，已在界面上高亮）`)
  }

  for (const f of due) {
    await markFired(f.key, advanceKey(f.advance))
    await pushNext(f, now)
  }

  if (due.length === 0) return
  if (settings.paused) return

  if (!settings.enabled) return

  if (inDnd(now)) {
    // 免打扰期间不弹，但**记下来**，时段结束后合并补发
    buffered.push(...due)
    console.log(`[提醒] 免打扰时段内到点 ${due.length} 条，先攒着`)
    return
  }

  emit(due, now)
}

/** 某条弹过之后，把它的下一次触发排进队列（不重复的就没有下一次） */
async function pushNext(f: ScheduledFire, now: Date): Promise<void> {
  const cfg = getCachedConfig()
  const rule = cfg.reminderRules.find((r) => r.id === f.ruleId)
  if (!rule || rule.repeat === 'none') return
  const state = await loadState()
  if (state.handled.includes(f.key)) return

  const next = nextFire(
    new Date(f.item.anchor),
    [f.advance],
    rule.repeat,
    rule.repeatCount,
    parseUntil(rule.repeatUntil),
    new Date(now.getTime() - GRACE_MS)
  )
  if (!next) return
  schedule.push({
    fireAt: next.fireAt.getTime(),
    key: f.key,
    ruleId: f.ruleId,
    advance: f.advance,
    occurrence: next.occurrence.toISOString(),
    item: f.item
  })
  schedule.sort((a, b) => a.fireAt - b.fireAt)
}

// ---------------------------------------------------------------------------
// 看门狗：免打扰结束后的补发 + 每日汇总
// ---------------------------------------------------------------------------

async function watchdog(now: Date): Promise<void> {
  // 免打扰结束 → 把攒下来的合并成一条补发
  if (buffered.length > 0 && !inDnd(now)) {
    const pending = buffered
    buffered = []
    console.log(`[提醒] 免打扰结束，补发 ${pending.length} 条`)
    emit(pending, now)
  }

  const cfg = getCachedConfig()
  const settings = cfg.reminderSettings
  if (!settings.enabled || !settings.summaryEnabled) return
  if (inDnd(now)) return

  const today = now.toISOString().slice(0, 10)
  if (settings.summaryLast === today) return

  const [h, m] = settings.summaryTime.split(':').map(Number)
  const dueAt = new Date(now)
  dueAt.setHours(h || 0, m || 0, 0, 0)
  if (now.getTime() < dueAt.getTime()) return

  // 标记"今天已经弹过"。放在弹之前写，避免弹窗失败导致反复弹
  await patchConfig({
    reminderSettings: { ...settings, summaryLast: today }
  })
  const payload = await buildSummary(now)
  events?.onSummary(payload)
}

// ---------------------------------------------------------------------------
// 每日汇总
// ---------------------------------------------------------------------------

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

export async function buildSummary(now: Date): Promise<SummaryPayload> {
  const matches = await buildMatches()
  const seen = new Set<string>()
  const items: ReminderItem[] = []
  for (const m of matches) {
    for (const it of m.items) {
      if (seen.has(it.key)) continue
      seen.add(it.key)
      items.push(it)
    }
  }

  const todayItems: { time: string; title: string }[] = []
  let weekCount = 0
  for (const it of items) {
    const d = daysUntil(new Date(it.anchor), now)
    if (d >= 0 && d <= 6) weekCount++
    if (d === 0) {
      const a = new Date(it.anchor)
      todayItems.push({
        time: `${String(a.getHours()).padStart(2, '0')}:${String(a.getMinutes()).padStart(2, '0')}`,
        title: it.title
      })
    }
  }
  todayItems.sort((a, b) => a.time.localeCompare(b.time))

  return {
    todayCount: todayItems.length,
    weekCount,
    todayItems,
    empty: todayItems.length === 0
  }
}

// ---------------------------------------------------------------------------
// 生命周期
// ---------------------------------------------------------------------------

export function start(): void {
  if (tickTimer) return
  tickTimer = setInterval(() => {
    void tick()
  }, TICK_MS)
  watchdogTimer = setInterval(() => {
    void (async () => {
      const now = new Date()
      if (now.getTime() - lastWatchdog < WATCHDOG_MS - 1000) return
      lastWatchdog = now.getTime()
      await watchdog(now)
    })()
  }, WATCHDOG_MS)
  console.log('[提醒] 调度器已启动')
}

export function stop(): void {
  if (tickTimer) clearInterval(tickTimer)
  if (watchdogTimer) clearInterval(watchdogTimer)
  tickTimer = null
  watchdogTimer = null
}

async function tick(): Promise<void> {
  const now = new Date()
  const settings = getCachedConfig().reminderSettings
  if (!settings.enabled || settings.paused) return

  // 稍后提醒是独立队列，不受免打扰以外的规则影响
  const snoozed = await takeDueSnoozes(now)
  if (snoozed.length > 0 && !inDnd(now) && events) {
    events.onDue(
      snoozed.map((s) => ({
        key: s.key,
        advance: s.advance,
        advanceLabel: '稍后提醒',
        title: s.title,
        note: '',
        anchor: s.fireAt,
        source: '',
        extra: [],
        daysLeft: 0
      })),
      false
    )
  }

  await processDue(now)
}

// ---------------------------------------------------------------------------
// 对外操作
// ---------------------------------------------------------------------------

/** 稍后提醒：到点再弹一次 */
export async function snooze(reminder: DueReminder, minutes: number): Promise<void> {
  const fireAt = new Date(Date.now() + minutes * 60000)
  await addSnooze({
    key: reminder.key,
    advance: reminder.advance,
    fireAt: fireAt.toISOString(),
    title: reminder.title
  })
  console.log(`[提醒] 稍后 ${minutes} 分钟：${reminder.title.slice(0, 20)}`)
}

/** 立即弹一条测试提醒，无视去重和到点判断 */
export function testFire(): void {
  if (!events) return
  const now = new Date()
  events.onDue(
    [
      {
        key: 'test',
        advance: 'test',
        advanceLabel: '测试',
        title: '这是一条测试提醒，用来确认弹窗、提示音和位置都正常。',
        note: '来自「提醒中心 → 立即测试提醒」',
        anchor: now.toISOString(),
        source: '手动触发',
        extra: [],
        daysLeft: 0
      }
    ],
    false
  )
}

/** 手动触发每日汇总（托盘菜单和界面都用它），不受"一天一次"限制 */
export async function fireSummaryNow(): Promise<void> {
  const payload = await buildSummary(new Date())
  events?.onSummary(payload)
}

/** 暂停/恢复。恢复后不补发暂停期间错过的。 */
export async function setPaused(paused: boolean): Promise<void> {
  const cfg = getCachedConfig()
  await patchConfig({ reminderSettings: { ...cfg.reminderSettings, paused } })
  if (paused) {
    buffered = []
    console.log('[提醒] 已暂停')
  } else {
    // 恢复时不补发：把积压的直接推进掉
    console.log('[提醒] 已恢复')
    await rebuild()
  }
}

/** 数据变了要重建排期 */
export function watchData(): void {
  data.onDataChanged(() => {
    void rebuild()
  })
}

// ---------------------------------------------------------------------------
// 提醒清单
// ---------------------------------------------------------------------------

/**
 * 给提醒界面用的清单。
 *
 * 和排期队列不同，这里**包含已处理的**（好让用户取消处理），
 * 并且把每条漏掉过、还没确认的提醒挂到对应行上——界面据此高亮。
 */
export async function buildReminderRows(): Promise<ReminderRow[]> {
  const now = new Date()
  const matches = await buildMatches({ includeHandled: true })
  const state = await loadState()
  const handledSet = new Set(state.handled)

  // 漏掉的按 (隐患, 提前量) 归到行上
  const missedByKey = new Map<string, { advance: string; advanceLabel: string; fireAt: string }[]>()
  for (const m of state.missed) {
    const list = missedByKey.get(m.key) ?? []
    list.push({ advance: m.advance, advanceLabel: m.advanceLabel, fireAt: m.fireAt })
    missedByKey.set(m.key, list)
  }

  const rows: ReminderRow[] = []
  const seen = new Set<string>()

  for (const match of matches) {
    for (const item of match.items) {
      if (seen.has(item.key)) continue
      seen.add(item.key)

      const handled = handledSet.has(item.key)
      // 已处理的没必要再算下次触发
      const nf = handled
        ? null
        : nextFire(
            new Date(item.anchor),
            match.rule.advances,
            match.rule.repeat,
            match.rule.repeatCount,
            parseUntil(match.rule.repeatUntil),
            now
          )

      const missed = (missedByKey.get(item.key) ?? []).sort((a, b) =>
        a.fireAt.localeCompare(b.fireAt)
      )

      rows.push({
        key: item.key,
        title: item.title,
        note: item.note,
        anchor: item.anchor,
        source: item.source,
        extra: item.extra,
        daysLeft: daysUntil(new Date(item.anchor), now),
        nextFireAt: nf ? nf.fireAt.toISOString() : null,
        nextAdvanceLabel: nf ? describeAdvance(nf.advance) : null,
        missed,
        handled
      })
    }
  }

  // 有漏掉的排最前，其次按整改期限由近到远
  rows.sort((a, b) => {
    const am = a.missed.length > 0 ? 0 : 1
    const bm = b.missed.length > 0 ? 0 : 1
    if (am !== bm) return am - bm
    return a.anchor.localeCompare(b.anchor)
  })

  return rows
}

export async function buildOverview(): Promise<ReminderOverview> {
  const cfg = getCachedConfig()
  const rows = await buildReminderRows()
  const now = new Date()
  return {
    total: rows.length,
    missedCount: rows.filter((r) => r.missed.length > 0).length,
    dueToday: rows.filter((r) => !r.handled && r.daysLeft === 0).length,
    overdue: rows.filter((r) => !r.handled && r.daysLeft < 0).length,
    enabled: cfg.reminderSettings.enabled,
    paused: cfg.reminderSettings.paused,
    inDnd: inDnd(now),
    hasData: data.hasData()
  }
}
