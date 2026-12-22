import type { CountGroup } from '../../shared/todo'
import type { ColumnRole } from '../../shared/types'
import { displayText, toDate } from '../../shared/values'
import { getCachedConfig } from '../store'
import { cellAt, type RowRef } from './rows'

/**
 * 台账（我负责的部门 + 全部状态）上的各种统计。
 *
 * **抽出来是因为快照和待办页都要用**：历史快照里存一份、待办页现算一份，
 * 如果两处各写一遍，早晚会算出两个不一样的"按期整改率"，
 * 用户看到历史和当前的数字对不上就不信了。
 *
 * 这一份文件只认台账——那份「只含未关闭」的明细里没有已关闭的记录，
 * 跟"完成"有关的指标在它上面全是空。
 */

function headerOf(role: ColumnRole): string {
  return getCachedConfig().columnMapping[role] ?? ''
}

/** 数一数某一列各取值有多少条 */
export function tallyColumn(rows: RowRef[], role: ColumnRole): CountGroup[] {
  const header = headerOf(role)
  if (!header) return []
  const m = new Map<string, number>()
  for (const r of rows) {
    const v = displayText(cellAt(r, header) ?? null).trim()
    if (!v) continue
    m.set(v, (m.get(v) ?? 0) + 1)
  }
  return [...m.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
}

/** 状态名里带"关闭/完成/验收"的算已完成。数据里是「问题已关闭」，但不写死全称 */
export function isClosedStatus(name: string): boolean {
  return name.includes('关闭') || name.includes('完成') || name.includes('验收')
}

function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}

export interface LedgerMetrics {
  byStatus: CountGroup[]
  bySeverity: CountGroup[]
  byDept: CountGroup[]
  /** 台账总条数 */
  total: number
  /** 其中状态算"已完成"的条数 */
  closed: number
  /**
   * 按期整改率（%）：**已关闭**的记录里，实际整改时间不晚于整改期限的比例。
   *
   * 分母是"两个日期都有的已关闭记录"，不是全部已关闭——缺日期的那些
   * 无从判断按期与否，算进去等于凭空拉低或拉高这个数。
   * 一条都算不出来时为 null，**不拿 0 或 100 冒充**。
   */
  onTimeRate: number | null
  /** 参与按期整改率计算的条数，界面上要说明"基于多少条算的" */
  onTimeBase: number
  /** 平均整改天数（发现时间 → 实际整改时间），只统计已关闭的；算不出为 null */
  avgRepairDays: number | null
}

export function computeLedgerMetrics(rows: RowRef[]): LedgerMetrics {
  const byStatus = tallyColumn(rows, 'status')
  const total = byStatus.reduce((n, g) => n + g.count, 0)
  const closed = byStatus.filter((g) => isClosedStatus(g.name)).reduce((n, g) => n + g.count, 0)

  const statusHeader = headerOf('status')
  const actualHeader = headerOf('actualDate')
  const deadlineHeader = headerOf('deadline')
  const foundHeader = headerOf('foundDate')

  let onTime = 0
  let onTimeBase = 0
  let spanSum = 0
  let spanCount = 0

  for (const row of rows) {
    const st = statusHeader ? displayText(cellAt(row, statusHeader) ?? null).trim() : ''
    if (!isClosedStatus(st)) continue

    const actual = actualHeader ? toDate(cellAt(row, actualHeader) ?? null) : null
    if (!actual) continue

    const deadline = deadlineHeader ? toDate(cellAt(row, deadlineHeader) ?? null) : null
    if (deadline) {
      onTimeBase++
      // 同一天算按期
      if (actual.getTime() <= deadline.getTime()) onTime++
    }

    const found = foundHeader ? toDate(cellAt(row, foundHeader) ?? null) : null
    if (found) {
      const days = daysBetween(found, actual)
      // 负数说明数据本身有问题（整改时间早于发现时间），不计入，免得拉低均值
      if (days >= 0) {
        spanSum += days
        spanCount++
      }
    }
  }

  return {
    byStatus,
    bySeverity: tallyColumn(rows, 'severity'),
    byDept: tallyColumn(rows, 'rectifyDept'),
    total,
    closed,
    onTimeRate: onTimeBase > 0 ? (onTime / onTimeBase) * 100 : null,
    onTimeBase,
    avgRepairDays: spanCount > 0 ? spanSum / spanCount : null
  }
}
