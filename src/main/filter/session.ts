import type { FilterPage, FilterRunResult } from '../../shared/data'
import type { Condition, FilterRule } from '../../shared/filter'
import { roleRef } from '../../shared/filter'
import type { ScopeScheme } from '../../shared/types'
import { compareDisplay, displayText } from '../../shared/values'
import { exportSelected, type ExportResult } from '../excel/export'
import { getCachedConfig } from '../store'
import * as data from '../data/session'
import { applyRule, collectRows, distinctValues, type FilterContext, type RowRef } from './engine'

/**
 * 筛选会话。
 *
 * 数据本身（那份 Excel）由 data/session 统一持有，隐患筛选和提醒中心共用。
 * 这里只管筛选相关的状态：上次的命中结果、表格的列。
 * 一万行量级的结果留在主进程内存里，渲染进程只要「命中多少条」和「这一页显示什么」，
 * 这样点列头排序不会把整表几兆数据通过 IPC 搬来搬去。
 */

interface Session {
  /** 上次筛选的结果。分页和排序都基于它，不用重跑筛选 */
  matched: RowRef[]
  /** 上次筛选时用的列名清单（取启用表的并集） */
  columns: string[]
}

const session: Session = { matched: [], columns: [] }

// 数据本身变了（换文件、改表头行、增减启用表），之前的筛选结果就作废了
data.onDataChanged(() => {
  session.matched = []
  session.columns = []
})

function currentContext(): FilterContext {
  const cfg = getCachedConfig()
  const activeId = cfg.scope.activeId
  const scope: ScopeScheme | null = cfg.scope.schemes.find((s) => s.id === activeId) ?? null
  return { columnMapping: cfg.columnMapping, scope, openStatuses: cfg.openStatuses }
}

// ---------------------------------------------------------------------------
// 对外操作（数据部分直接透传给 data/session）
// ---------------------------------------------------------------------------

export const importFile = data.importFile
export const setSheetEnabled = data.setSheetEnabled
export const setHeaderRow = data.setHeaderRow
export const getState = data.buildState
export const hasData = data.hasData

export function reset(): void {
  data.reset()
  session.matched = []
  session.columns = []
}

/** 跑一次筛选，结果存下来供分页和导出用 */
export function run(conditions: Condition[], combinator: 'and' | 'or'): FilterRunResult {
  const sheets = data.enabledSheets()
  const allRows = collectRows(sheets)
  const ctx = currentContext()
  const rule = { id: 'current', name: 'current', combinator, conditions }
  const matched = applyRule(rule, allRows, ctx)
  session.matched = matched

  // 表格的列：启用表表头的并集，保持首次出现顺序
  const cols: string[] = []
  const seen = new Set<string>()
  for (const s of sheets) {
    for (const h of s.headers) {
      if (!seen.has(h)) {
        seen.add(h)
        cols.push(h)
      }
    }
  }
  session.columns = cols

  const counts = new Map<string, number>()
  for (const r of matched) counts.set(r.sheetName, (counts.get(r.sheetName) ?? 0) + 1)

  // 各列有多少行是有值的。整列为空的列（区域、设备这种）默认不显示，
  // 否则它们白占宽度，把真正要看的列挤到屏幕外面去。
  const filledByCol = new Map<string, number>()
  for (const r of matched) {
    for (const h of cols) {
      const i = r.colIndex.get(h)
      if (i === undefined) continue
      const v = r.cells[i]
      if (v !== null && v !== undefined && !(typeof v === 'string' && v.trim() === '')) {
        filledByCol.set(h, (filledByCol.get(h) ?? 0) + 1)
      }
    }
  }

  return {
    matchCount: matched.length,
    totalCount: allRows.length,
    bySheet: sheets.map((s) => ({ name: s.name, count: counts.get(s.name) ?? 0 })),
    columnStats: cols.map((h) => ({ name: h, filled: filledByCol.get(h) ?? 0 }))
  }
}

/** 上次筛选命中的行。统计模块要拿它做分组。 */
export function matchedRows(): RowRef[] {
  return session.matched
}

/** 上次筛选命中的行数 */
export function matchedCount(): number {
  return session.matched.length
}

/** 取表格的一页 */
export function page(
  pageNo: number,
  pageSize: number,
  sortColumn: string | null,
  sortDir: 'asc' | 'desc'
): FilterPage {
  let rows = session.matched

  if (sortColumn) {
    // 快照一份再排，不动 session.matched 的原始顺序
    const sign = sortDir === 'asc' ? 1 : -1
    const idxOf = new Map<string, number>()
    rows = [...rows].sort((a, b) => {
      const get = (r: RowRef): string => {
        let i = idxOf.get(r.sheetName)
        if (i === undefined) {
          i = r.colIndex.get(sortColumn) ?? -1
          idxOf.set(r.sheetName, i)
        }
        return i < 0 ? '' : displayText(r.cells[i] ?? null)
      }
      return sign * compareDisplay(get(a), get(b))
    })
  }

  const total = rows.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  const safePage = Math.min(Math.max(1, Math.floor(pageNo)), totalPages)
  const start = (safePage - 1) * pageSize
  const slice = rows.slice(start, start + pageSize)

  const out: Record<string, string>[] = slice.map((r) => {
    const o: Record<string, string> = {}
    for (const h of session.columns) {
      const i = r.colIndex.get(h)
      o[h] = i === undefined ? '' : displayText(r.cells[i] ?? null)
    }
    return o
  })

  return { total, rows: out, excelRows: slice.map((r) => r.excelRow) }
}

/** 某列实际出现过哪些值，给「值多选」的候选列表用 */
export function distinct(header: string): string[] {
  return distinctValues(data.enabledSheets(), header)
}

export function columnList(): string[] {
  return session.columns.length > 0
    ? session.columns
    : [...new Set(data.enabledSheets().flatMap((s) => s.headers))]
}

/** 导出当前的筛选结果 */
export async function exportTo(targetPath: string): Promise<ExportResult> {
  const wb = data.getWorkbook()
  if (!wb) throw new Error('还没有导入任何数据。')
  if (session.matched.length === 0) throw new Error('当前筛选结果为空，没有可导出的内容。')

  const keepBySheet = new Map<string, number[]>()
  for (const r of session.matched) {
    const arr = keepBySheet.get(r.sheetName)
    if (arr) arr.push(r.excelRow)
    else keepBySheet.set(r.sheetName, [r.excelRow])
  }

  return exportSelected({
    sourcePath: wb.filePath,
    // 只导出启用的工作表，这样导出文件里不会混进没在用的表
    sheets: data.enabledSheets().map((s) => ({
      name: s.name,
      headerRow: s.headerRow,
      keepRows: keepBySheet.get(s.name) ?? []
    })),
    targetPath
  })
}


/**
 * 「我负责的隐患台账」的行：我的整改部门下的**全部状态**（含已关闭）。
 *
 * 固定条件、不读用户改过的预设——台账的口径不该跟着筛选页改来改去，
 * 它只回答"我负责的这些隐患现在都是什么状态"。
 * 闭环漏斗和闭环率需要已关闭的记录，那份明细里一条都没有。
 */
export function scopeLedgerRows(): RowRef[] {
  const cfg = getCachedConfig()
  const ctx: FilterContext = {
    columnMapping: cfg.columnMapping,
    scope: cfg.scope.schemes.find((x) => x.id === cfg.scope.activeId) ?? null,
    openStatuses: cfg.openStatuses
  }
  const rule: FilterRule = {
    id: 'ledger-scope',
    name: '我负责的范围（全部状态）',
    combinator: 'and',
    conditions: [
      {
        id: 'c1',
        kind: 'inScope',
        column: roleRef('rectifyDept'),
        scopeField: 'rectifyDepts'
      }
    ]
  }
  return applyRule(rule, collectRows(data.enabledSheets()), ctx)
}

/** 把给定的行另存成一份 Excel（整份重开原表、只留这些行，格式跟着保留） */
export async function exportRows(rows: RowRef[], targetPath: string): Promise<ExportResult> {
  const wb = data.getWorkbook()
  if (!wb) throw new Error('还没有导入任何数据。')
  if (rows.length === 0) throw new Error('没有可导出的内容。')

  const keepBySheet = new Map<string, number[]>()
  for (const r of rows) {
    const arr = keepBySheet.get(r.sheetName)
    if (arr) arr.push(r.excelRow)
    else keepBySheet.set(r.sheetName, [r.excelRow])
  }

  return exportSelected({
    sourcePath: wb.filePath,
    sheets: data.enabledSheets().map((s) => ({
      name: s.name,
      headerRow: s.headerRow,
      keepRows: keepBySheet.get(s.name) ?? []
    })),
    targetPath
  })
}
