/**
 * 筛选模型：条件类型、规则、以及「另存为」的记录。
 * 这里只有类型和文案，真正的求值在主进程（数据也在主进程）。
 */

import type { ColumnRole } from './types'
import { describeDateToken } from './values'

// ---------------------------------------------------------------------------
// 条件类型
// ---------------------------------------------------------------------------

export type ConditionKind =
  | 'equals'
  | 'notEquals'
  | 'contains'
  | 'notContains'
  | 'dateRange'
  | 'numberCompare'
  | 'isEmpty'
  | 'notEmpty'
  | 'pickValues'
  | 'inScope'
  | 'inOpenStatuses'

export type NumberOp = '>' | '>=' | '<' | '<=' | '=' | '!='

/** 条件需要用户填什么 */
export type ConditionInput =
  | 'text'
  | 'number'
  | 'dateRange'
  /** 从该列实际出现的值里勾选 */
  | 'picked'
  /** 引用设置中心的范围方案 */
  | 'scope'
  | 'none'

export interface ConditionKindMeta {
  kind: ConditionKind
  label: string
  input: ConditionInput
  hint: string
}

export const CONDITION_KINDS: ConditionKindMeta[] = [
  { kind: 'equals', label: '等于', input: 'text', hint: '整格内容完全相同' },
  { kind: 'notEquals', label: '不等于', input: 'text', hint: '整格内容不相同' },
  { kind: 'contains', label: '包含', input: 'text', hint: '格子里含有这段文字（不区分大小写）' },
  { kind: 'notContains', label: '不包含', input: 'text', hint: '格子里不含这段文字' },
  {
    kind: 'pickValues',
    label: '值多选',
    input: 'picked',
    hint: '从该列实际出现的值里勾选，可只勾几个'
  },
  { kind: 'dateRange', label: '日期范围', input: 'dateRange', hint: '日期落在起止之间（含边界）' },
  {
    kind: 'numberCompare',
    label: '数值比较',
    input: 'number',
    hint: '按数字大小比；内容不是数字时该行不算命中'
  },
  { kind: 'notEmpty', label: '非空', input: 'none', hint: '格子里有内容' },
  { kind: 'isEmpty', label: '为空', input: 'none', hint: '格子是空的' },
  {
    kind: 'inScope',
    label: '属于我负责的范围',
    input: 'scope',
    hint: '该列的值在设置中心当前启用的方案里'
  },
  {
    kind: 'inOpenStatuses',
    label: '属于「未关闭的问题状态」',
    input: 'none',
    hint: '该列的值在设置中心「未关闭的问题状态」清单里（可在那里增删）'
  }
]

export function conditionKindMeta(kind: ConditionKind): ConditionKindMeta {
  const m = CONDITION_KINDS.find((k) => k.kind === kind)
  if (!m) throw new Error(`未知的条件类型：${kind}`)
  return m
}

/** inScope 引用范围方案的哪一份名单 */
export type ScopeField = 'responsibleDepts' | 'rectifyDepts'

export const SCOPE_FIELDS: { value: ScopeField; label: string }[] = [
  { value: 'responsibleDepts', label: '我负责的责任部门' },
  { value: 'rectifyDepts', label: '我负责的整改部门' }
]

// ---------------------------------------------------------------------------
// 列引用
// ---------------------------------------------------------------------------

/**
 * 条件作用在哪一列。
 *
 * 刻意不直接存 Excel 的表头文字——用户下次导出的列名可能变
 * （这正是设置中心「列名映射」存在的理由）。所以存的是列引用：
 *   role:<角色>  指向角色，求值时用当前映射解析出真实表头，列名改了也不影响
 *   raw:<表头>   指向没被映射的自定义列，只能按表头文字匹配
 */
export type ColumnRef = string

export function roleRef(role: ColumnRole): ColumnRef {
  return `role:${role}`
}

export function rawRef(header: string): ColumnRef {
  return `raw:${header}`
}

export function parseColumnRef(ref: ColumnRef): { kind: 'role'; role: string } | { kind: 'raw'; header: string } {
  if (ref.startsWith('role:')) return { kind: 'role', role: ref.slice(5) }
  if (ref.startsWith('raw:')) return { kind: 'raw', header: ref.slice(4) }
  // 兜底：老数据里可能是裸表头
  return { kind: 'raw', header: ref }
}

// ---------------------------------------------------------------------------
// 条件
// ---------------------------------------------------------------------------

export interface Condition {
  id: string
  kind: ConditionKind
  /** 见上文 ColumnRef */
  column: ColumnRef
  /** 文本 / 数值比较的取值 */
  value?: string
  /** 数值比较的运算符 */
  numberOp?: NumberOp
  /** 日期范围，ISO 的 yyyy-MM-dd */
  dateFrom?: string
  dateTo?: string
  /** 值多选选中的显示文本 */
  picked?: string[]
  /** inScope 引用哪份名单 */
  scopeField?: ScopeField
}

export interface FilterRule {
  id: string
  name: string
  /** 条件之间怎么组合 */
  combinator: 'and' | 'or'
  conditions: Condition[]
  /** 内置预置规则（从真实数据反推的），可以改但不能删 */
  builtIn?: boolean
  /** 内置规则的说明，显示在界面上 */
  note?: string
}

/** 「另存为」记录：基于某个预设 + 叠加了哪些条件 */
export interface SavedFilter {
  id: string
  name: string
  baseRuleId: string | null
  /** 存一份名字，预设被删后这条记录还能看懂 */
  baseRuleName: string
  /** 叠加的条件（AND 到预设结果上） */
  extraConditions: Condition[]
  createdAt: string
  /** 上次导出到哪个目录，下次默认定位到这里 */
  lastExportDir?: string
  /** 上次匹配到多少条 */
  lastMatchCount?: number
}

// ---------------------------------------------------------------------------
// 文案
// ---------------------------------------------------------------------------

const NUMBER_OP_LABEL: Record<NumberOp, string> = {
  '>': '大于',
  '>=': '大于等于',
  '<': '小于',
  '<=': '小于等于',
  '=': '等于',
  '!=': '不等于'
}

/** 把列引用翻译成给用户看的文字。翻译不了就原样显示引用本身。 */
export type ColumnLabeler = (ref: ColumnRef) => string

export function describeCondition(c: Condition, label: ColumnLabeler): string {
  const col = c.column ? label(c.column) : '（未选列）'
  switch (c.kind) {
    case 'equals':
      return `${col} = ${c.value ?? ''}`
    case 'notEquals':
      return `${col} ≠ ${c.value ?? ''}`
    case 'contains':
      return `${col} 包含「${c.value ?? ''}」`
    case 'notContains':
      return `${col} 不包含「${c.value ?? ''}」`
    case 'pickValues': {
      const n = c.picked?.length ?? 0
      return `${col} 属于指定 ${n} 个值`
    }
    case 'dateRange': {
      const from = describeDateToken(c.dateFrom)
      const to = describeDateToken(c.dateTo)
      if (from && to) return `${col} 在 ${from} 到 ${to} 之间`
      if (to) return `${col} 不晚于 ${to}`
      if (from) return `${col} 不早于 ${from}`
      return `${col} 只要是日期`
    }
    case 'numberCompare':
      return `${col} ${NUMBER_OP_LABEL[c.numberOp ?? '>']} ${c.value ?? ''}`
    case 'notEmpty':
      return `${col} 非空`
    case 'isEmpty':
      return `${col} 为空`
    case 'inScope': {
      const label2 = SCOPE_FIELDS.find((s) => s.value === c.scopeField)?.label ?? '范围'
      return `${col} ∈ [${label2}]`
    }
    case 'inOpenStatuses':
      return `${col} ∈ [未关闭的问题状态]`
  }
}

export function describeRule(rule: FilterRule, label: ColumnLabeler): string {
  if (rule.conditions.length === 0) return '无条件（全部数据）'
  const joiner = rule.combinator === 'and' ? ' 且 ' : ' 或 '
  return rule.conditions.map((c) => describeCondition(c, label)).join(joiner)
}
