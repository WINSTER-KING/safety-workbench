import type { ColumnRole } from '../../shared/types'
import type {
  PeriodSuggestion,
  StatsDimension,
  StatsGroup,
  StatsOptions,
  StatsResult
} from '../../shared/stats'
import { displayText, toDate } from '../../shared/values'
import { getCachedConfig } from '../store'
import { cellAt, type RowRef } from '../data/rows'
import { loadSourceRows } from '../data/sourceFile'

/**
 * 统计：把隐患按维度分组数数。
 *
 * 基础数据统一来自 [[sourceFile]]——也就是「隐患筛选」上一次导出的那个文件。
 * 不按规则现算、也不用内存里的导入数据：
 *   - 用户在模块一导出了什么，这里就统计什么，口径一致
 *   - 找不到文件时明确提示"去跑一下模块一"，不拿别的数据凑
 *
 * 分组维度按用户提供的 PPT 样例：**整改部门** 和 **整改责任人**。
 * 另外两条也是用户明确要求的：**不要占比**、**只统计我负责的部门**。
 */

/** 岗位对应关系的键。用 JSON 数组，避免名字里带分隔符时歧义 */
function assignKey(dept: string, post: string): string {
  return JSON.stringify([dept, post])
}

function header(role: ColumnRole): string {
  return getCachedConfig().columnMapping[role] ?? ''
}

function dimensionFrom(
  counts: Map<string, number>,
  rowCount: number,
  missing: number,
  fromMapping = 0
): StatsDimension {
  const groups: StatsGroup[] = [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    // 数量多的排前面；数量相同按名字排，保证每次导出顺序一致
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))

  return { groups, total: rowCount, missing, fromMapping }
}

/**
 * 把分组名换成「部门显示名」。
 *
 * 只在**输出这一步**换算：分组和筛选始终用数据里的原名，改原名会让筛选
 * 一条都匹配不上（台账里「部门G」有 45 条，换成「部门G简称」
 * 就全丢了）。这里只是把给人看的标签换掉。
 *
 * 两个原名映射到同一个显示名时**要把计数加起来**，否则会输出两行同名。
 */
function applyDeptDisplayNames(dim: StatsDimension): StatsDimension {
  const alias = new Map<string, string>()
  for (const a of getCachedConfig().deptDisplayNames) {
    const from = a.from.trim()
    const to = a.to.trim()
    if (from && to) alias.set(from, to)
  }
  if (alias.size === 0) return dim

  const merged = new Map<string, number>()
  for (const g of dim.groups) {
    const name = alias.get(g.name) ?? g.name
    merged.set(name, (merged.get(name) ?? 0) + g.count)
  }

  return {
    ...dim,
    groups: [...merged.entries()]
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'))
  }
}

/**
 * 当前启用方案里「我负责的整改部门」。空集合表示没配，这时不按范围过滤。
 *
 * 导出给模块三用：重点隐患跟踪也要按同一份名单筛，
 * 两个模块的口径必须是同一个函数算出来的，不能各写一套。
 */
export function myScopeDepts(): Set<string> {
  const cfg = getCachedConfig()
  const scheme = cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId)
  return new Set((scheme?.rectifyDepts ?? []).map((d) => d.trim()).filter(Boolean))
}

function emptyResult(problem: string, sourceFile = '', sourceRows = 0): StatsResult {
  return {
    byDept: dimensionFrom(new Map(), 0, 0),
    byPerson: dimensionFrom(new Map(), 0, 0),
    rowCount: 0,
    excludedByScope: 0,
    sourceFile,
    sourceRows,
    problem
  }
}

export async function buildStats(opts: StatsOptions): Promise<StatsResult> {
  const src = await loadSourceRows()
  if (!src.exists) {
    return emptyResult(src.error ?? '读不到「隐患筛选」导出的文件。')
  }

  const picked: RowRef[] = src.rows
  if (picked.length === 0) {
    return emptyResult('这个文件里没有数据行。请先去「隐患筛选」重新导出一份。', src.fileName)
  }

  const deptHeader = header('rectifyDept')
  if (!deptHeader) {
    return emptyResult('「整改部门」这一列还没在设置中心里映射，无法分组统计。', src.fileName, picked.length)
  }

  // 只留我负责的部门。但**排除掉多少条要如实报出来**，
  // 否则用户会以为数据丢了。
  const scopeDepts = opts.onlyMyScope ? myScopeDepts() : new Set<string>()
  const useScope = scopeDepts.size > 0

  const rows: RowRef[] = []
  let excludedByScope = 0
  for (const row of picked) {
    if (!useScope) {
      rows.push(row)
      continue
    }
    const dept = displayText(cellAt(row, deptHeader) ?? null).trim()
    if (scopeDepts.has(dept)) rows.push(row)
    else excludedByScope++
  }

  const postHeader = header('dutyPost')

  // 岗位对应关系：`部门 + 岗位` → 整改人
  const assign = new Map<string, string>()
  for (const p of getCachedConfig().postAssignments) {
    if (!p.rectifier) continue
    assign.set(assignKey(p.rectifyDept, p.dutyPost), p.rectifier)
  }

  const deptCounts = new Map<string, number>()
  const personCounts = new Map<string, number>()
  let deptMissing = 0
  let personMissing = 0
  let fromMapping = 0

  for (const row of rows) {
    const dept = displayText(cellAt(row, deptHeader) ?? null).trim()
    if (dept) deptCounts.set(dept, (deptCounts.get(dept) ?? 0) + 1)
    else deptMissing++

    const post = postHeader ? displayText(cellAt(row, postHeader) ?? null).trim() : ''

    // 「整改责任人」一律从「工单执行岗位」经对应关系推。
    // 刻意**不**用「整改人」那一列：按用户的业务规则，整改人是整改之后
    // 才填的（填的是谁去修的），不达标还会退回待执行并留着上次那个人名，
    // 所以它代表不了"谁负责"。用户明确要求就用岗位。
    const person = post ? (assign.get(assignKey(dept, post)) ?? '') : ''

    if (person) {
      personCounts.set(person, (personCounts.get(person) ?? 0) + 1)
      fromMapping++
    } else {
      personMissing++
    }
  }

  const n = rows.length
  return {
    byDept: applyDeptDisplayNames(dimensionFrom(deptCounts, n, deptMissing)),
    byPerson: dimensionFrom(personCounts, n, personMissing, fromMapping),
    rowCount: n,
    excludedByScope,
    sourceFile: src.fileName,
    sourceRows: picked.length
  }
}

/** 统计周期：从数据里的整改期限范围推，取不到就让用户手填 */
export async function suggestPeriod(_opts: StatsOptions): Promise<PeriodSuggestion | null> {
  const deadlineHeader = header('deadline')
  if (!deadlineHeader) return null

  const src = await loadSourceRows()
  if (!src.exists) return null

  let min: Date | null = null
  let max: Date | null = null
  for (const row of src.rows) {
    const d = toDate(cellAt(row, deadlineHeader) ?? null)
    if (!d) continue
    if (!min || d.getTime() < min.getTime()) min = d
    if (!max || d.getTime() > max.getTime()) max = d
  }
  if (!min || !max) return null
  const iso = (d: Date): string => d.toISOString().slice(0, 10)
  return { from: iso(min), to: iso(max) }
}
