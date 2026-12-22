/**
 * 「待办」首页的数据结构。
 *
 * 这一页把三件事放一起：超期分级的待办清单、闭环漏斗、关键指标。
 * 数据全部来自「隐患筛选」导出的文件，判据和提醒中心完全一致——
 * 同一批隐患在两个页面上不能给出两个"还差几天"。
 */

/** 一个分组计数。漏斗的每一环、超期分级的每一档都用它 */
export interface CountGroup {
  name: string
  count: number
}

/**
 * 超期分级。
 *
 * 用户要的是"哪几条已经压不住了"，所以按超期天数分档，
 * 而不是笼统地叫"已超期"——超 1 天和超 20 天要采取的动作完全不一样。
 */
export type UrgencyLevel = 'overdue-deep' | 'overdue' | 'today' | 'due-soon' | 'later'

export interface TodoItem {
  key: string
  title: string
  /** 整改部门 */
  dept: string
  /** 整改期限（ISO） */
  deadline: string | null
  /** 距整改期限还有几天，负数 = 已超期 */
  daysLeft: number
  level: UrgencyLevel
}

export interface Kpi {
  key: string
  label: string
  /** 带单位格式化好的显示值 */
  display: string
  /**
   * 与上一次存档相比的变化量。没有可比的历史时为 null——
   * **不能拿 0 冒充**，那会让人以为"跟上期一样"。
   */
  delta: number | null
  /** 这个指标是大好还是小好，决定变化显示成红还是黄 */
  betterWhen: 'higher' | 'lower' | 'none'
}

export interface TodoHomeData {
  /** 待办清单（还没到期 + 已超期，按紧急度排序） */
  todos: TodoItem[]
  /** 超期分级计数，顺序固定：严重超期 / 已超期 / 今天 / 临期 */
  levels: CountGroup[]
  /** 闭环漏斗：按「问题状态」看各环节堆积 */
  funnel: CountGroup[]
  /** 关键指标 */
  kpis: Kpi[]
  /** 数据来源文件名（模块一导出的那份） */
  sourceFile: string
  /** 台账文件名（我负责的全部状态），漏斗用 */
  ledgerFile: string
  /** 历史存档的情况说明：存档数够不够、能不能做同环比 */
  archiveNote: string
  /** 读不到数据时的原话，界面上直接显示 */
  problem?: string
}

/**
 * 一次导出的历史快照。
 *
 * 只存**汇总数**，不复制 Excel 明细：这样历史几乎不占空间，
 * 也不会在存档目录里重复堆业务数据。
 */
export interface ArchiveSnapshot {
  /** 存档时刻，ISO */
  at: string
  /** 导出的文件名 */
  sourceFile: string
  /** 筛选规则名 */
  ruleName: string
  /** 当次导出的条数（待执行） */
  pending: number
  /** 台账条数（我负责的全部状态） */
  ledger: number
  /** 各维度计数，供趋势和同环比用 */
  byStatus: CountGroup[]
  bySeverity: CountGroup[]
  byDept: CountGroup[]
  /** 按期整改率（%），已关闭里实际整改时间不晚于整改期限的比例。算不出为 null */
  onTimeRate: number | null
  /** 平均整改天数（发现 → 实际整改），只算已关闭的。算不出为 null */
  avgRepairDays: number | null
}

/** 存档目录里的一份存档：文件名 + 内容 */
export interface ArchiveEntry {
  file: string
  at: string
  snapshot: ArchiveSnapshot
}
