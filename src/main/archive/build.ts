import type { ArchiveSnapshot } from '../../shared/todo'
import type { RowRef } from '../data/rows'
import { computeLedgerMetrics } from '../data/ledger'

/**
 * 构造一次导出的历史快照。
 *
 * **只存汇总数，不存明细**：一份几百字节，历史攒一年也不占地方，
 * 而且存档目录里不会重复堆业务数据（那本来就该留在用户自己的文件里）。
 */

export function buildSnapshot(args: {
  at: string
  sourceFile: string
  ruleName: string
  /** 模块一那份明细（只含未关闭：工单待执行 / 已转隐患）的行数 */
  pending: number
  /** 台账（我的部门 + 全部状态）的行 */
  ledgerRows: RowRef[]
}): ArchiveSnapshot {
  // 和待办页走同一个算法：两处各写一遍的话，历史数字和当前数字
  // 迟早会对不上，用户看到就会怀疑数据
  const m = computeLedgerMetrics(args.ledgerRows)
  return {
    at: args.at,
    sourceFile: args.sourceFile,
    ruleName: args.ruleName,
    pending: args.pending,
    ledger: args.ledgerRows.length,
    byStatus: m.byStatus,
    bySeverity: m.bySeverity,
    byDept: m.byDept,
    onTimeRate: m.onTimeRate,
    avgRepairDays: m.avgRepairDays
  }
}
