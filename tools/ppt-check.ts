/**
 * 开发期自检：重点隐患 PPT（模块三）的数据准备部分。
 *
 * 盯两条用户明确要求过的规则：
 *   1. **先按「整改部门」筛出我负责的部门**，范围外的整条不进第 1 页
 *      （重点隐患跟踪里本来就有这一列，不用去别处关联）
 *   2. 第 1 页的「整改期限」是用「问题描述」去模块一导出的那份文件里
 *      关联出来的，关联不上就留空、并如实报条数
 *
 * 剔掉的记录**按部门名报出来**，而不是只给个数字——重点隐患跟踪里的写法
 * 和设置中心登记的名单不一定一字不差，只给数字用户没法判断该不该补名单。
 *
 * 用法：
 *   npx esbuild tools/ppt-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/ppt-check.cjs --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=<测试目录> node tmp/ppt-check.cjs
 */
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { prepare, generate } from '../src/main/ppt/generate'
import { exportSelected } from '../src/main/excel/export'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { createDefaultConfig } from '../src/shared/types'
import { EMPTY_DEADLINE_TEXT } from '../src/shared/ppt'

const FILE = 'C:/Users/user/Desktop/工作台/问题跟踪 - 2026-09-14T171525.803.xlsx'
/** 重点隐患跟踪（用户手动上传的那份） */
const KEY = 'C:/Users/user/Desktop/工作台/重点隐患跟踪-20260909.xlsx'
const TEMPLATE = 'C:/Users/user/Desktop/工作台/闭环系统9.11.pptx'
const DIR = process.env.WB_TEST_DIR ?? '.'
const EXPORTED = `${DIR}/我负责的整改中隐患.xlsx`

const RULE = 'builtin-scope-open'
/** 预置的 9 个我负责的整改部门（后两个是重点隐患跟踪里的带前缀写法） */
const MY_DEPTS = [
  '部门A',
  '部门B',
  '部门C',
  '部门D',
  '部门E',
  '部门F',
  '部门G',
  '部门I',
  '部门J'
]

let pass = 0
let fail = 0

function eq(label: string, actual: unknown, expected: unknown): void {
  const a = String(actual)
  const e = String(expected)
  if (a === e) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}\n      实际 ${a}\n      期望 ${e}`)
  }
}

function ok(label: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}${detail ? `  ${detail}` : ''}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${detail ? `  ${detail}` : ''}`)
  }
}

async function main(): Promise<void> {
  const cfg = createDefaultConfig()
  cfg.filterRules = cfg.filterRules.filter((r) => r.id === RULE)
  await saveConfig(cfg)
  await loadConfig(true)

  // ---------------------------------------------------------------- 准备数据
  console.log('【1】准备：导入隐患表，按模块一的规则筛出一份文件')
  await data.importFile(FILE)
  const rule = cfg.filterRules[0]
  const matched = applyRule(rule, collectRows(data.enabledSheets()), {
    columnMapping: cfg.columnMapping,
    scope: cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId) ?? null
  })
  eq('筛出的待执行条数', matched.length, 77)
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: matched.map((r) => r.excelRow) }],
    targetPath: EXPORTED
  })
  const cfg2 = await loadConfig()
  await saveConfig({
    ...cfg2,
    lastFilterExport: { path: EXPORTED, at: new Date().toISOString(), ruleName: rule.name, rows: 77 }
  })
  await loadConfig(true)

  // ---------------------------------------------------------------- 第 1 页
  console.log()
  console.log('【2】第 1 页：重点隐患跟踪按「整改部门」筛我负责的范围')
  const r = await prepare(KEY)

  const total = r.rows.length
  const excludedTotal = r.excludedDepts.reduce((n, d) => n + d.count, 0)
  ok('筛掉了范围外的记录', excludedTotal > 0, `剔除 ${excludedTotal} 条`)
  eq('留下的 + 剔除的 = 跟踪表里有描述的条数', total + excludedTotal, 19)

  console.log('    剔除明细：')
  for (const d of r.excludedDepts) console.log(`      ${d.name}  ${d.count} 条`)
  ok(
    '剔除的都不是我负责的部门',
    r.excludedDepts.every((d) => !MY_DEPTS.includes(d.name))
  )

  // 一条重点观察的样例：整改部门写的是带前缀的写法，严格匹配下可能不在名单里。
  // 这里不断言它必须留下，只把结果打出来。
  const sampleRow = r.rows.find((row) => row.cells[2].includes('示例'))
  console.log(`    样例那条：${sampleRow ? '留下了' : '被剔掉了'}`)

  console.log()
  console.log('【3】第 1 页：整改期限从模块一导出的文件里关联')
  eq('关联上的条数', r.filledDeadline, 12)
  eq('关联不上的条数', r.missingDeadline, 5)
  eq('关联上 + 关联不上 = 留下的行数', r.filledDeadline + r.missingDeadline, total)

  // 用户定的规矩：暂时没定整改期限的格子填「/」，不能留空——
  // 空格子看着像"忘了填"，一个斜杠才读得出"还没定"的意思
  const deadlineCol = r.headers.indexOf('整改期限')
  eq(
    '未关联的行填的是「/」',
    r.rows.filter((row) => !row.deadlineMatched).every((row) => row.cells[deadlineCol] === EMPTY_DEADLINE_TEXT),
    true
  )
  eq(
    '已关联的行不是「/」',
    r.rows.filter((row) => row.deadlineMatched).every((row) => row.cells[deadlineCol] !== EMPTY_DEADLINE_TEXT),
    true
  )

  // 数据层**允许**带 Excel 的单元格内换行：Alt+Enter 存的就是 \r\n（或 \x0b），
  // 压平是 pptgen 那边 flatten_text 的活。这里只挡住它处理不了的怪字符，
  // 「生成物格子里干不干净」由 tools/check-pptx.py 验收。
  const FLATTENABLE = new Set([0x0a, 0x0d, 0x0b, 0x0c])
  const weird: string[] = []
  for (const [i, row] of r.rows.entries()) {
    for (const [ci, c] of row.cells.entries()) {
      for (const ch of c) {
        const cp = ch.codePointAt(0) ?? 0
        if (cp < 0x20 && !FLATTENABLE.has(cp)) {
          weird.push(`第${i + 1}行「${r.headers[ci]}」有 U+${cp.toString(16).padStart(4, '0').toUpperCase()}`)
        }
      }
    }
  }
  ok('没有 flatten_text 处理不了的控制字符', weird.length === 0, weird.slice(0, 4).join('；'))

  console.log()
  console.log('【4】第 2、3 页：走模块二同一份统计')
  eq('第2页分组数（按整改责任人）', r.page2.length, new Set(r.page2.map((g) => g.name)).size)
  eq('第3页分组数（按整改部门）', r.page3.length, 7)
  // 显示名生效：数据里的原名是「部门G」，PPT 上要是「部门G简称」
  ok('第3页用的是显示名「部门G简称」', r.page3.some((g) => g.name === '部门G简称'))
  ok('第3页不该出现原名', !r.page3.some((g) => g.name === '部门G'))
  eq(
    '第3页其余部门都在我负责的范围里',
    r.page3.map((g) => g.name).filter((c) => c !== '部门G简称').every((c) => MY_DEPTS.includes(c)),
    true
  )
  eq('第3页合计 = 参与统计条数', r.page3.reduce((n, g) => n + g.count, 0), 77)

  console.log()
  console.log('【5】真跑一遍生成（要 pptgen.exe 已经打好包）')
  const out = `${DIR}/重点隐患-自检.pptx`
  const res = await generate(KEY, TEMPLATE, out)
  eq('生成成功', res.ok, true)
  if (!res.ok) {
    console.log('   ', res.error)
  } else {
    eq('生成了 3 页', res.pages.length, 3)
    eq('第1页填的行数', res.pages[0].tableRows, total)
    console.log(`    产物：${out}`)
    console.log('    （格子里的空行/换行要用 tools/check-pptx.py 查，Node 读不了 zip）')
  }

  console.log()
  console.log(`结果：通过 ${pass}，失败 ${fail}`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
