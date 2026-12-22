/**
 * 开发期自检：拿真实数据跑筛选引擎，确认能复现出你给的样例结果。
 * 用法同 parse-check。
 */
import { readWorkbook } from '../src/main/excel/read'
import { collectRows, applyRule, distinctValues, type FilterContext } from '../src/main/filter/engine'
import type { Condition, FilterRule } from '../src/shared/filter'
import { roleRef, describeCondition, describeRule } from '../src/shared/filter'
import { DEFAULT_COLUMN_MAPPING, type ScopeScheme } from '../src/shared/types'
import { displayText, todayUtc } from '../src/shared/values'

const PATH =
  'C:\\Users\\user\\Desktop\\工作台\\问题跟踪 - 2026-09-14T171525.803.xlsx'

/** 用户确认的「我负责的整改部门」 */
const RECTIFY_DEPTS = [
  '部门A',
  '部门B',
  '部门C',
  '部门D',
  '部门E',
  '部门F',
  '部门G'
]

const scope: ScopeScheme = {
  id: 'demo',
  name: '方案A',
  responsibleDepts: [],
  rectifyDepts: RECTIFY_DEPTS
}

const ctx: FilterContext = { columnMapping: DEFAULT_COLUMN_MAPPING, scope }

let seq = 0
function cond(c: Partial<Condition> & Pick<Condition, 'kind' | 'column'>): Condition {
  return { id: `c${seq++}`, ...c }
}

/** 下周一（含）的 ISO 日期 */
function nextMondayIso(): string {
  const t = todayUtc()
  const wd = (t.getUTCDay() + 6) % 7 // 0 = 周一
  const add = wd === 0 ? 7 : 7 - wd
  const d = new Date(t.getTime() + add * 86400000)
  return d.toISOString().slice(0, 10)
}

async function main(): Promise<void> {
  const lb = await readWorkbook(PATH)
  const rows = collectRows(lb.sheets)
  console.log(`读入 ${lb.sheets.length} 张表，共 ${rows.length} 行`)

  const label = (ref: string): string => {
    const r = ref.startsWith('role:') ? ref.slice(5) : null
    return r ? DEFAULT_COLUMN_MAPPING[r as keyof typeof DEFAULT_COLUMN_MAPPING] ?? ref : ref.slice(4)
  }

  // --- 用例1：我负责的整改部门 ∪ 工单待执行 ---
  const ruleA: FilterRule = {
    id: 'a',
    name: '我负责的整改中隐患',
    combinator: 'and',
    conditions: [
      cond({ kind: 'inScope', column: roleRef('rectifyDept'), scopeField: 'rectifyDepts' }),
      cond({ kind: 'equals', column: roleRef('status'), value: '工单待执行' })
    ]
  }
  const hitA = applyRule(ruleA, rows, ctx)
  console.log()
  console.log('【用例1】' + describeRule(ruleA, label))
  console.log(`  命中 ${hitA.length} 条    （Python 同口径算出 77 条；你的样例 75 条）`)

  // --- 用例2：整改期限 <= 下周一 ---
  const monday = nextMondayIso()
  const ruleB: FilterRule = {
    id: 'b',
    name: '本周到期隐患',
    combinator: 'and',
    conditions: [cond({ kind: 'dateRange', column: roleRef('deadline'), dateTo: monday })]
  }
  const hitB = applyRule(ruleB, rows, ctx)
  console.log()
  console.log(`【用例2】${describeCondition(ruleB.conditions[0], label)}`)
  console.log(`  下周一 = ${monday}，命中 ${hitB.length} 条`)

  // --- 用例3：三种条件叠加，验证组合逻辑 ---
  const ruleC: FilterRule = {
    id: 'c',
    name: '重要 + 我负责的整改部门 + 期限在下周一前',
    combinator: 'and',
    conditions: [
      cond({ kind: 'equals', column: roleRef('severity'), value: '重要' }),
      cond({ kind: 'inScope', column: roleRef('rectifyDept'), scopeField: 'rectifyDepts' }),
      cond({ kind: 'dateRange', column: roleRef('deadline'), dateTo: monday })
    ]
  }
  const hitC = applyRule(ruleC, rows, ctx)
  console.log()
  console.log('【用例3】' + describeRule(ruleC, label))
  console.log(`  命中 ${hitC.length} 条`)
  for (const r of hitC.slice(0, 5)) {
    const i = r.colIndex
    console.log(
      `    序号${displayText(r.cells[i.get('序号')!])} | ${displayText(r.cells[i.get('严重程度')!])} | ` +
        `${displayText(r.cells[i.get('整改部门')!])} | ${displayText(r.cells[i.get('整改期限')!])}`
    )
  }

  // --- 用例4：OR 组合 ---
  const ruleD: FilterRule = {
    id: 'd',
    name: '重要 或 是否超期=是',
    combinator: 'or',
    conditions: [
      cond({ kind: 'equals', column: roleRef('severity'), value: '重要' }),
      cond({ kind: 'equals', column: roleRef('overdue'), value: '是' })
    ]
  }
  console.log()
  console.log('【用例4】' + describeRule(ruleD, label))
  console.log(`  命中 ${applyRule(ruleD, rows, ctx).length} 条`)

  // --- 用例5：值多选 ---
  const statusValues = distinctValues(lb.sheets, '问题状态')
  console.log()
  console.log(`【用例5】值多选 —— 「问题状态」这一列实际有 ${statusValues.length} 个值:`)
  console.log(`  ${statusValues.join(' / ')}`)
  const ruleE: FilterRule = {
    id: 'e',
    name: '状态多选',
    combinator: 'and',
    conditions: [
      cond({
        kind: 'pickValues',
        column: roleRef('status'),
        picked: ['工单待执行', '问题待分析']
      })
    ]
  }
  console.log(`  勾选「工单待执行 + 问题待分析」-> ${applyRule(ruleE, rows, ctx).length} 条`)

  // --- 用例6：非空 / 为空 ---
  const ruleF: FilterRule = {
    id: 'f',
    name: '整改期限为空',
    combinator: 'and',
    conditions: [cond({ kind: 'isEmpty', column: roleRef('deadline') })]
  }
  console.log()
  console.log(`【用例6】整改期限为空 -> ${applyRule(ruleF, rows, ctx).length} 条  (Python 算出 22 条)`)

  // --- 用例7：数值比较 ---
  const ruleG: FilterRule = {
    id: 'g',
    name: '序号 > 1400',
    combinator: 'and',
    conditions: [cond({ kind: 'numberCompare', column: roleRef('index'), numberOp: '>', value: '1400' })]
  }
  console.log(`【用例7】序号 > 1400 -> ${applyRule(ruleG, rows, ctx).length} 条  (应为 41 条)`)
}

void main()
