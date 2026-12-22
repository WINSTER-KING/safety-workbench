import type { CountGroup, Kpi, TodoHomeData, TodoItem, UrgencyLevel } from '../../shared/todo'
import { displayText, toDate } from '../../shared/values'
import { getCachedConfig } from '../store'
import { loadLedgerRows, loadSourceRows } from '../data/sourceFile'
import { listSnapshots } from '../archive/state'
import { cellAt } from '../data/rows'
import { computeLedgerMetrics, isClosedStatus } from '../data/ledger'

/**
 * 「待办」首页的数据。
 *
 * 三个来源，各司其职：
 *   - 模块一导出的**明细**（只含未关闭：工单待执行 / 已转隐患）→ 待办清单
 *   - 模块一导出的**台账**（我的部门 + 全部状态）→ 闭环漏斗、闭环率
 *   - 历史**存档** → 与上期对比
 *
 * 判据（"还剩几天"）和提醒中心是同一套：都以 utcToday 为基准。
 * 同一批隐患在两个页面上不能给出两个数，否则用户就不信了。
 */

/** 超期分级的档位与顺序。顺序固定，界面上按这个顺序显示 */
const LEVELS: { key: UrgencyLevel; name: string }[] = [
  { key: 'overdue-deep', name: '超期 7 天以上' },
  { key: 'overdue', name: '已超期' },
  { key: 'today', name: '今天到期' },
  { key: 'due-soon', name: '3 天内到期' },
  { key: 'later', name: '更晚' }
]

/** 超期 7 天以上算"严重"——到这个程度基本要单独解释了 */
const DEEP_OVERDUE_DAYS = 7
/** 提前几天算"临期" */
const DUE_SOON_DAYS = 3

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 今天（UTC 语义），和 shared/values 的约定一致 */
function utcToday(): Date {
  const d = new Date()
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()))
}

/** 两个 UTC 日期相差几天（b - a），只按日历天数算 */
function daysBetween(a: Date, b: Date): number {
  return Math.round((b.getTime() - a.getTime()) / 86_400_000)
}

function levelOf(daysLeft: number): UrgencyLevel {
  if (daysLeft < 0) return daysLeft <= -DEEP_OVERDUE_DAYS ? 'overdue-deep' : 'overdue'
  if (daysLeft === 0) return 'today'
  if (daysLeft <= DUE_SOON_DAYS) return 'due-soon'
  return 'later'
}

/**
 * 与上期对比。
 *
 * **比的是"上一个不同日"的存档**，不是"上一份"。同一天里连着导两次，
 * 跟几小时前比没有任何意义，只会让人以为出了变化。
 */
function previousArchive(
  entries: {
    at: string
    snapshot: {
      pending: number
      byStatus: CountGroup[]
      onTimeRate: number | null
      avgRepairDays: number | null
    }
  }[],
  todayKey: string
) {
  return entries.find((e) => e.at.slice(0, 10) !== todayKey)
}

export async function buildTodoHome(): Promise<TodoHomeData> {
  const [src, ledger] = await Promise.all([loadSourceRows(), loadLedgerRows()])

  const empty = (problem: string, sourceFile = '', ledgerFile = ''): TodoHomeData => ({
    todos: [],
    levels: LEVELS.map((l) => ({ name: l.name, count: 0 })),
    funnel: [],
    kpis: [],
    sourceFile,
    ledgerFile,
    archiveNote: '',
    problem
  })

  if (!src.exists) {
    return empty(src.error ?? '读不到「隐患筛选」导出的文件。')
  }

  const cfg = getCachedConfig()
  const today = utcToday()
  const todayKey = `${today.getUTCFullYear()}-${pad2(today.getUTCMonth() + 1)}-${pad2(today.getUTCDate())}`

  const descHeader = cfg.columnMapping['description'] ?? ''
  const deptHeader = cfg.columnMapping['rectifyDept'] ?? ''
  const deadlineHeader = cfg.columnMapping['deadline'] ?? ''

  // ---- 待办清单 ----------------------------------------------------------
  const todos: TodoItem[] = []
  for (const row of src.rows) {
    const d = toDate(deadlineHeader ? (cellAt(row, deadlineHeader) ?? null) : null)
    // 没有整改期限的排不进待办——"什么时候要"都不知道，没法排优先级
    if (!d) continue
    const daysLeft = daysBetween(today, d)
    const desc = displayText(cellAt(row, descHeader) ?? null).trim()
    if (!desc) continue
    todos.push({
      key: `${d.toISOString().slice(0, 10)}|${desc}`,
      title: desc,
      dept: deptHeader ? displayText(cellAt(row, deptHeader) ?? null).trim() : '',
      deadline: d.toISOString(),
      daysLeft,
      level: levelOf(daysLeft)
    })
  }
  // 最急的排前面；同一天的按描述排，保证每次顺序一致
  todos.sort((a, b) => a.daysLeft - b.daysLeft || a.title.localeCompare(b.title, 'zh-CN'))

  const levelCounts = new Map<UrgencyLevel, number>()
  for (const t of todos) levelCounts.set(t.level, (levelCounts.get(t.level) ?? 0) + 1)
  const levels = LEVELS.map((l) => ({ name: l.name, count: levelCounts.get(l.key) ?? 0 }))

  // ---- 台账上的各项统计 --------------------------------------------------
  // 漏斗、闭环率、按期整改率、平均整改天数都从这一处来——
  // 历史快照用的是同一个函数，两边的数字不会打架
  const m = ledger.exists ? computeLedgerMetrics(ledger.rows) : null
  const funnel = m?.byStatus ?? []

  // ---- 关键指标 ----------------------------------------------------------
  const overdue = todos.filter((t) => t.daysLeft < 0)
  const overdueDays = overdue.map((t) => -t.daysLeft)
  const closedRate = m && m.total > 0 ? (m.closed / m.total) * 100 : null

  const entries = await listSnapshots()
  const prev = previousArchive(entries, todayKey)

  /** 和上期比一个百分点类的指标。两边都得有值才给数——缺一边就留空 */
  const pctDelta = (now: number | null, before: number | null | undefined): number | null =>
    now === null || before === null || before === undefined ? null : now - before

  const kpis: Kpi[] = [
    {
      key: 'pending',
      label: '待办隐患',
      display: `${todos.length} 条`,
      delta: prev ? todos.length - prev.snapshot.pending : null,
      betterWhen: 'lower'
    },
    {
      key: 'overdue',
      label: '已超期',
      display: `${overdue.length} 条`,
      delta: null,
      betterWhen: 'lower'
    },
    {
      key: 'closedRate',
      label: '闭环率',
      display: closedRate === null ? '—' : `${closedRate.toFixed(0)}%`,
      delta: null, // 下面补
      betterWhen: 'higher'
    },
    {
      key: 'onTimeRate',
      label: '按期整改率',
      display: m?.onTimeRate == null ? '—' : `${m.onTimeRate.toFixed(0)}%`,
      delta: pctDelta(m?.onTimeRate ?? null, prev?.snapshot.onTimeRate),
      betterWhen: 'higher'
    },
    {
      key: 'avgRepairDays',
      label: '平均整改天数',
      display: m?.avgRepairDays == null ? '—' : `${m.avgRepairDays.toFixed(1)} 天`,
      delta: pctDelta(m?.avgRepairDays ?? null, prev?.snapshot.avgRepairDays),
      betterWhen: 'lower'
    },
    {
      key: 'avgOverdue',
      label: '平均超期',
      display:
        overdueDays.length > 0
          ? `${(overdueDays.reduce((a, b) => a + b, 0) / overdueDays.length).toFixed(1)} 天`
          : '—',
      delta: null,
      betterWhen: 'lower'
    }
  ]

  // 闭环率的环比：上期快照里也存了 byStatus，能算出来
  if (prev && closedRate !== null) {
    const prevStatus = prev.snapshot.byStatus ?? []
    const prevClosed = prevStatus.filter((g) => isClosedStatus(g.name)).reduce((n, g) => n + g.count, 0)
    const prevTotal = prevStatus.reduce((n, g) => n + g.count, 0)
    if (prevTotal > 0) kpis[2].delta = closedRate - (prevClosed / prevTotal) * 100
  }

  const archiveNote = prev
    ? `与上期（${prev.at.slice(0, 10)}）对比`
    : entries.length > 0
      ? '今天已经导过几次了，同一天里不做环比——上一份是今天的，比了也没意义'
      : '还没有历史存档，所以暂时没有环比。以后再导出几次，这里就会出现趋势'

  return {
    todos,
    levels,
    funnel,
    kpis,
    sourceFile: src.fileName,
    ledgerFile: ledger.fileName,
    archiveNote,
    problem: ledger.exists
      ? undefined
      : '闭环漏斗要读「我负责的隐患台账」，现在还没有。去「隐患筛选」重新导出一份就会一并生成——' +
        '那份「待执行」的明细里没有已关闭的记录，算不出各环节堆积。'
  }
}
