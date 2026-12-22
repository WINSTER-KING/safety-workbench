/**
 * 求「下一次触发时刻」。
 *
 * 两处是旧提醒工具用血换来的经验，这里都保留：
 *
 * 1. **「月」不能折算成天数**。9/14 提前一个月是 8/14，用 30 天算会得到 8/15。
 *    所以加减一律走日历月，用 addMonths。
 *
 * 2. **重复序列的起点必须前移**。逐次迭代的话，单个任务的耗时随起始日期变早线性增长
 *    （1900 年起「每天」重复要迭代几万次）。按整周/整年前移可以跳过大量无用迭代，
 *    而序列完全不变——因为 364 天正好 52 周，星期几不变。
 *    但 **repeatCount 有值时不能前移**，因为次数是从原始起点算起的总次数。
 */

import type { Advance, RepeatKind } from '../../shared/reminder'

const DAY_MS = 86400000

// ---------------------------------------------------------------------------
// 日期加减（全部按 UTC，和数据的日期语义保持一致）
// ---------------------------------------------------------------------------

export function addDays(d: Date, n: number): Date {
  return new Date(d.getTime() + n * DAY_MS)
}

/**
 * 加 n 个日历月。
 * 目标月没有这一天时返回 null（例如 1/31 加一个月）。
 * 这对应旧工具里的行为：「每月」遇 31 号时，2 月不提醒。
 */
export function addMonths(d: Date, n: number): Date | null {
  const y = d.getUTCFullYear()
  const m = d.getUTCMonth() + n
  const day = d.getUTCDate()
  const targetY = y + Math.floor(m / 12)
  const targetM = ((m % 12) + 12) % 12
  const lastDay = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate()
  if (day > lastDay) return null
  return new Date(
    Date.UTC(targetY, targetM, day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds())
  )
}

/**
 * 减去一个提前量。
 * 月和日分开减：先减月（不可逆时往前找最近的合法日），再减日/时/分。
 */
export function subtractAdvance(d: Date, a: Advance): Date {
  let cur = d
  if (a.month) {
    let applied = addMonths(cur, -a.month)
    // 8/31 减一个月：9 月没有 31 号那种情况不会出现在减月里，
    // 但 3/31 减一个月要到 2 月，没有 31 号 → 退到该月最后一天
    if (!applied) {
      const y = cur.getUTCFullYear()
      const m = cur.getUTCMonth() - a.month
      const targetY = y + Math.floor(m / 12)
      const targetM = ((m % 12) + 12) % 12
      const lastDay = new Date(Date.UTC(targetY, targetM + 1, 0)).getUTCDate()
      applied = new Date(
        Date.UTC(targetY, targetM, lastDay, cur.getUTCHours(), cur.getUTCMinutes(), cur.getUTCSeconds())
      )
    }
    cur = applied
  }
  if (a.day) cur = addDays(cur, -a.day)
  if (a.hour) cur = new Date(cur.getTime() - a.hour * 3600000)
  if (a.minute) cur = new Date(cur.getTime() - a.minute * 60000)
  return cur
}

// ---------------------------------------------------------------------------
// 重复序列
// ---------------------------------------------------------------------------

/** 周几，0 = 周一 …… 6 = 周日 */
function weekIdx(d: Date): number {
  return (d.getUTCDay() + 6) % 7
}

/** 落在周末就顺延到下一个工作日（对应 dateutil 的行为） */
function toWeekday(d: Date): Date {
  const w = weekIdx(d)
  if (w === 5) return addDays(d, 2) // 周六 → 周一
  if (w === 6) return addDays(d, 1) // 周日 → 周一
  return d
}

/**
 * 从 start 起，按 repeat 逐次产生发生时刻。
 * start 必须是序列上的一个点（已经前移好的），这样迭代次数才可控。
 */
function* iterate(start: Date, repeat: RepeatKind): Generator<Date> {
  let cur = start
  let i = 0
  // 上限只是防止极端参数把界面卡死，正常远用不到
  while (i < 200000) {
    yield cur
    i++
    switch (repeat) {
      case 'daily':
        cur = addDays(cur, 1)
        break
      case 'weekly':
        cur = addDays(cur, 7)
        break
      case 'weekdays': {
        // 往后找下一个工作日
        let next = addDays(cur, 1)
        while (weekIdx(next) >= 5) next = addDays(next, 1)
        cur = next
        break
      }
      case 'monthly': {
        let next = addMonths(cur, 1)
        // 没有这一天（如 2 月没有 31 号）就继续往后找
        let guard = 0
        while (!next && guard < 24) {
          guard++
          const probe = addMonths(cur, 1 + guard)
          if (probe) {
            next = probe
            break
          }
        }
        if (!next) return
        cur = next
        break
      }
      default:
        return
    }
  }
}

/**
 * 把重复序列的起点前移，跳过大量无用迭代。
 * 只在「次数不限」时可用——次数是从原始起点算的，前移会改变语义。
 *
 * 前移量都取整周期：整周（7 天，星期几不变）或整年（12 个月，「几号」不变），
 * 所以前移后的序列和原序列逐项一致。
 */
function fastForward(anchor: Date, repeat: RepeatKind, target: Date): Date {
  const span = target.getTime() - anchor.getTime()
  const days = Math.floor(span / DAY_MS)
  if (days <= 400) return anchor // 跨度不大，没必要前移

  const weeks = Math.floor(days / 7) - 1
  switch (repeat) {
    case 'daily':
      return addDays(anchor, days - 1)
    case 'weekly':
    case 'weekdays':
      // 7 天 = 1 周。工作日序列按整周前移完全等价
      return addDays(anchor, weeks * 7)
    case 'monthly': {
      const years = Math.floor(days / 365) - 1
      if (years <= 0) return anchor
      const shifted = addMonths(anchor, years * 12)
      // 2/29 加整年可能落到不存在的日子，那就退回去不前移
      return shifted ?? anchor
    }
    default:
      return anchor
  }
}

export interface Occurrence {
  /** 事件发生时刻 */
  at: Date
  /** 这是第几次发生，从 1 开始 */
  index: number
}

/**
 * 求严格晚于 after 的第一个发生时刻。
 * 没有后续发生（次数用完 / 超过截止日 / 一次性事件已过）时返回 null。
 */
export function nextOccurrence(
  anchor: Date,
  repeat: RepeatKind,
  repeatCount: number | null,
  repeatUntil: Date | null,
  after: Date
): Occurrence | null {
  if (repeat === 'none') {
    if (repeatCount !== null && repeatCount < 1) return null
    if (repeatUntil && anchor.getTime() > repeatUntil.getTime()) return null
    return anchor.getTime() > after.getTime() ? { at: anchor, index: 1 } : null
  }

  // 只有「每个工作日」才把落在周末的起点顺延到周一。
  // 别的重复类型不能动起点——1/31 是周六，一旦被挪成 2/2，
  // 整个月度序列就从 2 号开始跑了（实测踩过）。
  const base = repeat === 'weekdays' ? toWeekday(anchor) : anchor

  // 有次数限制时不前移（次数是原始起点算起的总次数）
  const start = repeatCount !== null ? base : fastForward(base, repeat, after)

  let index = 1
  // 前移过的部分要补上它代表的序号，否则 repeatCount 判断会错
  if (start.getTime() !== base.getTime()) {
    const skippedDays = Math.round((start.getTime() - base.getTime()) / DAY_MS)
    if (repeat === 'weekdays') index += Math.round((skippedDays / 7) * 5)
    else if (repeat === 'weekly') index += Math.round(skippedDays / 7)
    else if (repeat === 'monthly') index += Math.round(skippedDays / 30)
    else index += skippedDays
  }

  for (const at of iterate(start, repeat)) {
    if (repeatCount !== null && index > repeatCount) return null
    if (repeatUntil && at.getTime() > repeatUntil.getTime()) return null
    if (at.getTime() > after.getTime()) return { at, index }
    index++
  }
  return null
}

// ---------------------------------------------------------------------------
// 触发时刻
// ---------------------------------------------------------------------------

export interface NextFire {
  /** 弹窗时刻 */
  fireAt: Date
  /** 对应的事件发生时刻 */
  occurrence: Date
  /** 命中的提前量 */
  advance: Advance
}

/**
 * 求某条提醒接下来该在什么时候弹。
 *
 * 对每个提前量分别求解，取最早的。
 * 注意要在**反推之后校验**：加一个月再减一个月不一定回到原处
 * （8/31 加一月是 9/30，9/30 减一月是 8/30，落回过去了），
 * 校验不过就往后找下一个事件。
 */
export function nextFire(
  anchor: Date,
  advances: Advance[],
  repeat: RepeatKind,
  repeatCount: number | null,
  repeatUntil: Date | null,
  now: Date
): NextFire | null {
  let best: NextFire | null = null

  for (const advance of advances) {
    const delta = subtractAdvance(anchor, advance)
    // 求「满足 occ - delta > now 的第一个 occ」，等价于 occ > now + delta
    const after = new Date(now.getTime() + (anchor.getTime() - delta.getTime()))

    let occ = nextOccurrence(anchor, repeat, repeatCount, repeatUntil, after)
    let fireAt = occ ? subtractAdvance(occ.at, advance) : null

    // 校验：反推出来的时刻必须真的在 now 之后，否则往后找
    let retry = 0
    while (occ && fireAt && fireAt.getTime() <= now.getTime() && retry < 8) {
      retry++
      occ = nextOccurrence(anchor, repeat, repeatCount, repeatUntil, occ.at)
      fireAt = occ ? subtractAdvance(occ.at, advance) : null
    }
    if (!occ || !fireAt) continue
    if (fireAt.getTime() <= now.getTime()) continue

    if (!best || fireAt.getTime() < best.fireAt.getTime()) {
      best = { fireAt, occurrence: occ.at, advance }
    }
  }

  return best
}

/** 距某天还有几天（按自然日算，今天 = 0） */
export function daysUntil(target: Date, now: Date): number {
  const a = Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), target.getUTCDate())
  const b = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  return Math.round((a - b) / DAY_MS)
}
