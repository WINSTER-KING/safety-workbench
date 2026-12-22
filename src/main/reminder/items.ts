import type { ColumnRole } from '../../shared/types'
import type { ReminderItem, ReminderRule } from '../../shared/reminder'
import { displayText, toDate } from '../../shared/values'
import { COLUMN_ROLES } from '../../shared/types'
import { getCachedConfig } from '../store'
import { cellAt, type RowRef } from '../data/rows'
import { loadSourceRows } from '../data/sourceFile'
import { evaluateConditions, type FilterContext } from '../filter/engine'
import type { ScopeScheme } from '../../shared/types'
import { loadState } from './state'

/**
 * 把隐患行按提醒规则转成提醒项。
 *
 * 基础数据统一来自 [[sourceFile]]——「隐患筛选」上一次导出的那个文件。
 * 之前这里读的是内存里导入的数据（自动载入的**原始台账**），
 * 那和用户筛出来的是两回事：他会收到范围外、已关闭的隐患的提醒。
 * 现在统一到一份文件，提醒的就是他筛出来的那批。
 *
 * 字段对应关系（都在设置中心里可改）：
 *   事件时间 ← 整改期限
 *   标题     ← 问题描述
 *   备注     ← 整改人
 * 这几个角色没配好时，这条规则生不出提醒项——界面上要提示用户去配。
 */

export interface RuleMatch {
  rule: ReminderRule
  items: ReminderItem[]
  /** 这条规则为什么生不出提醒项（数据源没准备好、角色没映射等） */
  problem?: string
}

function currentContext(): FilterContext {
  const cfg = getCachedConfig()
  const activeId = cfg.scope.activeId
  const scope: ScopeScheme | null = cfg.scope.schemes.find((s) => s.id === activeId) ?? null
  return { columnMapping: cfg.columnMapping, scope, openStatuses: cfg.openStatuses }
}

/** 弹窗里额外展示的字段。跳过已经用掉的三个角色。 */
const EXTRA_ROLES: ColumnRole[] = [
  'index',
  'severity',
  'status',
  'responsibleDept',
  'rectifyDept',
  'rectifier',
  'station',
  'centerStation'
]

export async function buildMatches(opts?: { includeHandled?: boolean }): Promise<RuleMatch[]> {
  const cfg = getCachedConfig()

  const src = await loadSourceRows()
  if (!src.exists) {
    // 数据源没准备好：把原因挂在每条规则上，界面统一显示
    return cfg.reminderRules.map((rule) => ({
      rule,
      items: [],
      problem: src.error ?? '读不到「隐患筛选」导出的文件。'
    }))
  }

  const rows: RowRef[] = src.rows
  const ctx = currentContext()
  const state = await loadState()
  // 弹窗和排期要跳过已处理的；但提醒清单里要能看到它们（好取消处理）
  const handled = opts?.includeHandled ? new Set<string>() : new Set(state.handled)

  const headerOf = (role: ColumnRole): string => cfg.columnMapping[role] ?? ''
  const deadlineHeader = headerOf('deadline')
  const titleHeader = headerOf('description')

  const out: RuleMatch[] = []

  for (const rule of cfg.reminderRules) {
    if (!rule.enabled) continue

    if (!deadlineHeader) {
      out.push({
        rule,
        items: [],
        problem: '「整改期限」这一列还没在设置中心里映射，无法确定提醒时间。'
      })
      continue
    }

    const items: ReminderItem[] = []
    for (const row of rows) {
      const raw = cellAt(row, deadlineHeader)
      const anchor = toDate(raw ?? null)
      // 整改期限为空是正常的（用户说过用 / 代替，表示还没定），跳过就好
      if (!anchor) continue
      if (!evaluateConditions(rule.conditions, rule.combinator, row, ctx)) continue

      const key = `${row.sheetName}#${row.excelRow}`
      if (handled.has(key)) continue

      items.push(buildItem(row, key, anchor, titleHeader, cfg.columnMapping))
    }

    out.push({ rule, items })
  }

  return out
}

function buildItem(
  row: RowRef,
  key: string,
  anchor: Date,
  titleHeader: string,
  mapping: Record<string, string>
): ReminderItem {
  const title = titleHeader ? displayText(cellAt(row, titleHeader) ?? null) : ''
  const note = displayText(cellAt(row, mapping['rectifier'] ?? '') ?? null)

  const extra: { label: string; value: string }[] = []
  for (const role of EXTRA_ROLES) {
    const header = mapping[role]
    if (!header) continue
    const v = displayText(cellAt(row, header) ?? null)
    if (!v) continue
    const label = COLUMN_ROLES.find((r) => r.key === role)?.label ?? header
    extra.push({ label, value: v })
  }

  return {
    key,
    // 标题为空时退回「整改期限」，别弹一个空壳出来
    title: title || `（${displayText(anchor)} 到期）`,
    note,
    anchor: anchor.toISOString(),
    source: `${row.sheetName} 第 ${row.excelRow} 行`,
    extra
  }
}
