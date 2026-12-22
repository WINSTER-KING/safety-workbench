import type {
  ColumnRef,
  Condition,
  FilterRule,
  ScopeField
} from '../../shared/filter'
import { parseColumnRef } from '../../shared/filter'
import type { CellValue } from '../../shared/data'
import type { ScopeScheme } from '../../shared/types'
import {
  comparableText,
  displayText,
  endOfDay,
  isBlank,
  resolveDateToken,
  startOfDay,
  toDate,
  toNumber
} from '../../shared/values'
import type { LoadedSheet } from '../excel/read'
import { buildColumnIndex, collectRows, type RowRef } from '../data/rows'
import { OPEN_PROBLEM_STATUSES } from '../../shared/presets'

// 行级访问（RowRef / buildColumnIndex / collectRows）已经搬到 data/rows，
// 筛选和提醒共用。这里原样转出去，调用方不用改。
export { buildColumnIndex, collectRows }
export type { RowRef }

export interface FilterContext {
  /** 角色 → 当前映射的 Excel 列名 */
  columnMapping: Record<string, string>
  /** 当前启用的范围方案，没有就是 null */
  scope: ScopeScheme | null
  /** 算「未关闭」的问题状态清单（设置中心里可改）；不给就用默认那两个 */
  openStatuses?: string[]
}

/** 列引用 → 真实的 Excel 列名。角色没映射就返回 null。 */
export function resolveHeader(ref: ColumnRef, ctx: FilterContext): string | null {
  const p = parseColumnRef(ref)
  if (p.kind === 'role') {
    const h = ctx.columnMapping[p.role]
    return h && h.trim() ? h : null
  }
  return p.header || null
}

/**
 * 取该行在指定列上的值。
 * 返回 undefined 表示**这张表里没有这一列**，与「格子是空的」（null）是两回事。
 */
function cellOf(row: RowRef, ref: ColumnRef, ctx: FilterContext): CellValue | undefined {
  const header = resolveHeader(ref, ctx)
  if (!header) return undefined
  const idx = row.colIndex.get(header)
  if (idx === undefined) return undefined
  return row.cells[idx] ?? null
}

function scopeList(field: ScopeField | undefined, ctx: FilterContext): string[] | null {
  if (!ctx.scope) return null
  return ctx.scope[field ?? 'responsibleDepts'] ?? []
}

/** 单个条件是否命中 */
export function evaluateCondition(
  c: Condition,
  row: RowRef,
  ctx: FilterContext
): boolean {
  const cell = cellOf(row, c.column, ctx)
  // 表里根本没有这一列：一律判不命中。
  // 不把「缺列」当成「空值」，否则对缺列的表做「为空」筛选会莫名其妙全中。
  if (cell === undefined) return false

  switch (c.kind) {
    case 'equals':
      return comparableText(cell) === (c.value ?? '').trim()

    case 'notEquals':
      return comparableText(cell) !== (c.value ?? '').trim()

    case 'contains': {
      const needle = (c.value ?? '').trim().toLowerCase()
      if (!needle) return true
      return comparableText(cell).toLowerCase().includes(needle)
    }

    case 'notContains': {
      const needle = (c.value ?? '').trim().toLowerCase()
      if (!needle) return true
      return !comparableText(cell).toLowerCase().includes(needle)
    }

    case 'pickValues': {
      const picked = c.picked ?? []
      // 一个都没勾 = 该列全部排除（和旧工具里「清空」的语义一致）
      return picked.includes(displayText(cell))
    }

    case 'dateRange': {
      const d = toDate(cell)
      if (!d) return false
      // 边界支持相对写法（@nextMonday 这类），每次求值都按「今天」现算，
      // 这样"下周一到期的隐患"这种规则放多久都不会过期
      if (c.dateFrom) {
        const from = resolveDateToken(c.dateFrom)
        if (from && d.getTime() < startOfDay(from).getTime()) return false
      }
      if (c.dateTo) {
        const to = resolveDateToken(c.dateTo)
        if (to && d.getTime() > endOfDay(to).getTime()) return false
      }
      return true
    }

    case 'numberCompare': {
      const a = toNumber(cell)
      const b = toNumber(c.value ?? '')
      if (a === null || b === null) return false
      switch (c.numberOp ?? '>') {
        case '>':
          return a > b
        case '>=':
          return a >= b
        case '<':
          return a < b
        case '<=':
          return a <= b
        case '=':
          return a === b
        case '!=':
          return a !== b
      }
    }

    case 'notEmpty':
      return !isBlank(cell)

    case 'isEmpty':
      return isBlank(cell)

    case 'inScope': {
      const list = scopeList(c.scopeField, ctx)
      if (!list || list.length === 0) return false
      const v = comparableText(cell)
      return list.some((x) => x.trim() === v)
    }

    case 'inOpenStatuses': {
      const list = ctx.openStatuses ?? OPEN_PROBLEM_STATUSES
      if (list.length === 0) return false
      const v = comparableText(cell)
      return list.some((x) => x.trim() === v)
    }
  }
}

/** 一组条件按组合方式求值。空条件集视为「全部通过」。 */
export function evaluateConditions(
  conditions: Condition[],
  combinator: 'and' | 'or',
  row: RowRef,
  ctx: FilterContext
): boolean {
  if (conditions.length === 0) return true
  if (combinator === 'and') {
    return conditions.every((c) => evaluateCondition(c, row, ctx))
  }
  return conditions.some((c) => evaluateCondition(c, row, ctx))
}

/** 按规则筛出一批行 */
export function applyRule(rule: FilterRule, rows: RowRef[], ctx: FilterContext): RowRef[] {
  // 没有任何条件时直接返回全部——没必要逐行跑一遍
  if (rule.conditions.length === 0) return rows
  return rows.filter((r) => evaluateConditions(rule.conditions, rule.combinator, r, ctx))
}

/** 在某列上做值为空、需要给出候选值时用 */
export function distinctValues(
  sheets: LoadedSheet[],
  header: string,
  limit = 5000
): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const sheet of sheets) {
    const idx = buildColumnIndex(sheet).get(header)
    if (idx === undefined) continue
    for (const r of sheet.rows) {
      const t = displayText(r.cells[idx] ?? null)
      if (seen.has(t)) continue
      seen.add(t)
      out.push(t)
      if (out.length >= limit) return out
    }
  }
  return out
}
