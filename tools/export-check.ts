/**
 * 开发期自检：跑一轮「筛选 → 保格式导出 → 重新读回」，
 * 确认导出的行数、内容、日期都对得上（这是最容易出错的环节）。
 */
import { promises as fs } from 'node:fs'
import { readWorkbook } from '../src/main/excel/read'
import { exportSelected } from '../src/main/excel/export'
import { collectRows, applyRule, type FilterContext } from '../src/main/filter/engine'
import type { Condition, FilterRule } from '../src/shared/filter'
import { roleRef } from '../src/shared/filter'
import { DEFAULT_COLUMN_MAPPING, type ScopeScheme } from '../src/shared/types'
import { displayText } from '../src/shared/values'

const DIR = 'C:\\Users\\user\\Desktop\\工作台'
const OUT = 'C:\\Users\\user\\AppData\\Local\\Temp\\wb-export-test'

const scope: ScopeScheme = {
  id: 'demo',
  name: '方案A',
  responsibleDepts: [],
  rectifyDepts: [
    '部门A',
    '部门B',
    '部门C',
    '部门D',
    '部门E',
    '部门F',
    '部门G'
  ]
}
const ctx: FilterContext = { columnMapping: DEFAULT_COLUMN_MAPPING, scope }

function cond(c: Omit<Condition, 'id'>, i: number): Condition {
  return { id: `c${i}`, ...c }
}

async function check(source: string, rule: FilterRule, outName: string): Promise<void> {
  console.log('='.repeat(76))
  console.log(`源文件: ${source}`)
  const lb = await readWorkbook(`${DIR}\\${source}`)
  const rows = collectRows(lb.sheets)
  const hit = applyRule(rule, rows, ctx)
  console.log(`  规则「${rule.name}」命中 ${hit.length} 条`)

  const keepBySheet = new Map<string, number[]>()
  for (const r of hit) {
    const arr = keepBySheet.get(r.sheetName) ?? []
    arr.push(r.excelRow)
    keepBySheet.set(r.sheetName, arr)
  }

  const target = `${OUT}\\${outName}`
  const res = await exportSelected({
    sourcePath: `${DIR}\\${source}`,
    sheets: lb.sheets.map((s) => ({
      name: s.name,
      headerRow: s.headerRow,
      keepRows: keepBySheet.get(s.name) ?? []
    })),
    targetPath: target
  })
  console.log(`  已导出 -> ${res.targetPath}`)
  console.log(`  保留 ${res.keptRows} 行；移除工作表 ${res.removedSheets.length} 张`)

  // --- 读回来核对 ---
  const back = await readWorkbook(target)
  const backRows = collectRows(back.sheets)
  console.log(`  读回: ${back.sheets.length} 张表, ${backRows.length} 行`)
  if (backRows.length !== hit.length) {
    console.log(`  !! 行数不一致：期望 ${hit.length}，实际 ${backRows.length}`)
    return
  }

  // 逐行比对「问题描述 + 整改期限」这两列，最容易暴露删行错位。
  // 比较前把换行和连续空白压平：Excel 往返会把 \r\n 规范成 \n，
  // 那属于文本表示的差异，不是数据丢了。
  const flat = (s: string): string => s.replace(/\s+/g, ' ').trim()
  const keyOf = (r: { colIndex: Map<string, number>; cells: unknown[] }): string => {
    const d = r.colIndex.get('问题描述')
    const t = r.colIndex.get('整改期限')
    return `${d === undefined ? '' : flat(displayText(r.cells[d] as never))}|${
      t === undefined ? '' : displayText(r.cells[t] as never)
    }`
  }
  const want = new Set(hit.map(keyOf))
  const bad = backRows.filter((r) => !want.has(keyOf(r)))
  console.log(
    bad.length === 0
      ? '  ✓ 逐行比对一致（问题描述 + 整改期限 全部对上）'
      : `  !! 有 ${bad.length} 行对不上`
  )
  for (const r of bad.slice(0, 5)) {
    console.log(`     读回行 ${r.excelRow}: ${keyOf(r).slice(0, 70)}`)
  }
  // 反过来看：命中的行有没有在导出文件里缺失
  const backSet = new Set(backRows.map(keyOf))
  const missing = hit.filter((r) => !backSet.has(keyOf(r)))
  if (missing.length > 0) {
    console.log(`  !! 有 ${missing.length} 条命中记录在导出文件里找不到:`)
    for (const r of missing.slice(0, 5)) {
      console.log(`     源行 ${r.excelRow}: ${keyOf(r).slice(0, 70)}`)
    }
  }

  const sz = (await fs.stat(target)).size
  console.log(`  导出文件大小: ${(sz / 1024).toFixed(1)} KB`)
}

async function main(): Promise<void> {
  await fs.mkdir(OUT, { recursive: true })

  // 用例1：主表按「我负责的整改部门 + 工单待执行」筛，再导出
  await check(
    '问题跟踪 - 2026-09-14T171525.803.xlsx',
    {
      id: 'a',
      name: '我负责的整改中隐患',
      combinator: 'and',
      conditions: [
        cond(
          { kind: 'inScope', column: roleRef('rectifyDept'), scopeField: 'rectifyDepts' },
          1
        ),
        cond({ kind: 'equals', column: roleRef('status'), value: '工单待执行' }, 2)
      ]
    },
    '导出-主表筛选.xlsx'
  )

  // 用例2：重点隐患跟踪（有合并标题 + 分组行），只保留「重要」的
  await check(
    '重点隐患跟踪-20260909.xlsx',
    {
      id: 'b',
      name: '序号前 5 条',
      combinator: 'and',
      conditions: [cond({ kind: 'numberCompare', column: roleRef('index'), numberOp: '<=', value: '5' }, 1)]
    },
    '导出-重点隐患前5条.xlsx'
  )
}

void main()
