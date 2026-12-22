/**
 * 开发期自检：统计表生成（模块二）。
 *
 * 流程按用户的真实用法走：
 *   1. 导入隐患表
 *   2. 按「我负责的整改中隐患」筛出待执行的 → 导出成一个文件（这一步是模块一干的）
 *   3. 统计**那个文件**
 *
 * 口径（用户确认过的）：
 *   - 数据来源 = 模块一导出的文件（找不到就提示去跑模块一）
 *   - 只统计「我负责的整改部门」范围内的
 *   - 不出占比，只要数量
 *   - 样式照用户样例 PPT 的蓝白斑马纹
 *
 * 用法：
 *   npx esbuild tools/stats-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/stats-check.cjs --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=<测试目录> node tmp/stats-check.cjs
 */
import { rmSync } from 'node:fs'
import ExcelJS from 'exceljs'
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { buildStats, suggestPeriod } from '../src/main/stats/build'
import { exportStats } from '../src/main/stats/export'
import { exportSelected } from '../src/main/excel/export'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { inspectSourceFile } from '../src/main/data/sourceFile'
import { createDefaultConfig } from '../src/shared/types'

const FILE = 'C:/Users/user/Desktop/工作台/问题跟踪 - 2026-09-14T171525.803.xlsx'
const DIR = process.env.WB_TEST_DIR ?? '.'
/** 模块一导出的文件 */
const EXPORTED = `${DIR}/我负责的整改中隐患.xlsx`
/** 模块二自己导出的统计表 */
const OUT = `${DIR}/统计表.xlsx`

const RULE = 'builtin-scope-open'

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

function count(dim: { groups: { name: string; count: number }[] }, name: string): number {
  return dim.groups.find((g) => g.name === name)?.count ?? 0
}

async function main(): Promise<void> {
  const cfg = createDefaultConfig()
  cfg.filterRules = cfg.filterRules.filter((r) => r.id === RULE)
  await saveConfig(cfg)
  await loadConfig(true)

  console.log('【1】导入数据')
  const state = await data.importFile(FILE)
  eq('数据行数', state.totalRows, 1441)

  console.log()
  console.log('【2】模拟模块一：筛选后导出成一个文件')
  const rule = cfg.filterRules[0]
  const matched = applyRule(rule, collectRows(data.enabledSheets()), {
    columnMapping: cfg.columnMapping,
    scope: cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId) ?? null
  })
  eq('规则筛出的条数（待执行的）', matched.length, 77)
  await exportSelected({
    sourcePath: FILE,
    sheets: [
      {
        name: 'sheet1',
        headerRow: 1,
        keepRows: matched.map((r) => r.excelRow)
      }
    ],
    targetPath: EXPORTED
  })
  ok('导出成功', true, EXPORTED)

  console.log()
  console.log('【3】找不到文件时要提示去跑模块一')
  // 把配置指到一个不存在的文件
  const cfgMissing = await loadConfig()
  await saveConfig({
    ...cfgMissing,
    lastFilterExport: { path: `${DIR}/不存在的文件.xlsx`, at: new Date().toISOString(), ruleName: '', rows: 0 }
  })
  await loadConfig(true)
  const missing = await buildStats({ onlyMyScope: true, useMapping: true })
  eq('不给数据', missing.rowCount, 0)
  ok(
    '提示里点名要先去模块一',
    (missing.problem ?? '').includes('隐患筛选'),
    missing.problem?.split('\n')[0]
  )

  // 没有任何记录时也要提示
  const cfgNone = await loadConfig()
  await saveConfig({ ...cfgNone, lastFilterExport: null })
  await loadConfig(true)
  const none = await buildStats({ onlyMyScope: true, useMapping: true })
  ok('没记录文件路径时也提示', (none.problem ?? '').includes('隐患筛选'))

  // 恢复成模块一导出的那份
  const cfgBack = await loadConfig()
  await saveConfig({
    ...cfgBack,
    lastFilterExport: { path: EXPORTED, at: new Date().toISOString(), ruleName: rule.name, rows: 77 }
  })
  await loadConfig(true)

  console.log()
  console.log('【4】读模块一导出的那个文件来统计')
  const opts = { onlyMyScope: true, useMapping: true }
  const inspect = await inspectSourceFile()
  ok('文件检查通过', inspect.exists, `${inspect.rows} 行`)
  eq('文件里的行数 = 筛选结果', inspect.rows, 77)

  const r = await buildStats(opts)
  eq('参与统计条数', r.rowCount, 77)
  eq('来源文件名', r.sourceFile, '我负责的整改中隐患.xlsx')
  eq('来源行数', r.sourceRows, 77)
  ok('没有 problem', !r.problem)
  ok('远远小于全表（说明没拿全部数据凑）', r.rowCount < 200, `${r.rowCount} vs 全表 1441`)

  console.log()
  console.log('【5】按整改部门分组')
  eq('分组数', r.byDept.groups.length, 7)
  eq('部门A', count(r.byDept, '部门A'), 29)
  eq('部门B', count(r.byDept, '部门B'), 19)
  eq('部门C', count(r.byDept, '部门C'), 13)
  eq('部门D', count(r.byDept, '部门D'), 11)
  eq('部门E', count(r.byDept, '部门E'), 2)
  eq('部门F', count(r.byDept, '部门F'), 2)
  // 显示名生效：数据里的原名是「部门G」，输出时换成「部门G简称」。
  // 注意分组数还是 7——换的只是标签，没把两个部门并到一起。
  eq('部门G简称（显示名）', count(r.byDept, '部门G简称'), 1)
  eq('原名不该再出现', count(r.byDept, '部门G'), 0)
  eq('合计', r.byDept.groups.reduce((n, g) => n + g.count, 0), 77)
  ok(
    '分组按数量从多到少排',
    r.byDept.groups.every((g, i, arr) => i === 0 || arr[i - 1].count >= g.count)
  )
  ok('没有 ratio 字段（用户不要占比）', !('ratio' in (r.byDept.groups[0] as object)))

  console.log()
  console.log('【6】范围外的数据会被排除并如实报数')
  // 临时把数据源指到没筛选过的全表，应当排除掉 864 条
  const cfgFull = await loadConfig()
  await saveConfig({
    ...cfgFull,
    lastFilterExport: { path: FILE, at: new Date().toISOString(), ruleName: '', rows: 1441 }
  })
  await loadConfig(true)
  const full = await buildStats({ onlyMyScope: true, useMapping: true })
  eq('全表参与统计的 = 范围内', full.rowCount, 577)
  eq('排除掉的不在范围内的', full.excludedByScope, 1441 - 577)
  ok('排除条数是正数', full.excludedByScope > 0, `${full.excludedByScope} 条`)
  eq('范围外的部门没混进来（其他部门1）', count(full.byDept, '其他部门1'), 0)
  // 换回模块一导出的那份
  await saveConfig({
    ...cfgFull,
    lastFilterExport: { path: EXPORTED, at: new Date().toISOString(), ruleName: rule.name, rows: 77 }
  })
  await loadConfig(true)

  console.log()
  console.log('【7】按整改人统计 —— 岗位对应关系补全')
  const withMap = await buildStats({ ...opts, useMapping: true })
  const noMap = await buildStats({ ...opts, useMapping: false })
  eq('补全前后总人数一致（都是 77 条）', withMap.byPerson.groups.reduce((n, g) => n + g.count, 0), 77)
  ok(
    '开启补全后空值更少或持平',
    withMap.byPerson.missing <= noMap.byPerson.missing,
    `${noMap.byPerson.missing} → ${withMap.byPerson.missing}`
  )

  console.log()
  console.log('【8】统计周期')
  const p = await suggestPeriod(opts)
  ok('能从整改期限推出周期', p !== null, p ? `${p.from} ~ ${p.to}` : '')

  console.log()
  console.log('【9】导出 Excel')
  const res = await exportStats({
    targetPath: OUT,
    result: r,
    period: '2026-01-01 ~ 2026-12-31',
    source: `我负责的整改中隐患.xlsx（${r.rowCount} 条）`
  })
  ok('文件写出来了', !!res.targetPath)

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(OUT)
  eq('工作表数', wb.worksheets.length, 2)
  eq('第一张表名', wb.worksheets[0].name, '按整改部门统计')
  eq('第二张表名', wb.worksheets[1].name, '按整改人统计')

  const ws = wb.worksheets[0]
  // 注意：ExcelJS 里 getCell(3) 会创建那个单元格、把 columnCount 撑大，
  // 所以判断列数必须在碰第三列之前做
  ok('没有占比列', ws.columnCount <= 2, `实际 ${ws.columnCount} 列`)
  eq(
    '表头只有两列',
    [1, 2].map((c) => ws.getRow(4).getCell(c).value ?? '').join('|'),
    '整改部门|数量'
  )
  eq('第一条数据', ws.getRow(5).getCell(1).value, r.byDept.groups[0].name)

  // 导出的表也要用显示名——PPT 和 Excel 是配套交给同一份汇报材料的，
  // 一个写「部门G简称」一个写「部门G」会很别扭
  const exportedNames: unknown[] = []
  for (let i = 5; i <= ws.rowCount; i++) exportedNames.push(ws.getRow(i).getCell(1).value)
  ok('导出的表里有显示名「部门G简称」', exportedNames.includes('部门G简称'))
  ok('导出的表里没有原名', !exportedNames.includes('部门G'))

  let totalRow = -1
  for (let i = 1; i <= ws.rowCount; i++) {
    if (ws.getRow(i).getCell(1).value === '合计') totalRow = i
  }
  ok('有合计行', totalRow > 0, `第 ${totalRow} 行`)
  eq('合计数量', ws.getRow(totalRow).getCell(2).value, 77)

  console.log()
  console.log('【10】样式要和样例 PPT 一致（蓝白间隔）')
  const argb = (row: ExcelJS.Row, col: number): string => {
    const f = row.getCell(col).fill
    if (!f || f.type !== 'pattern') return '(无填充)'
    const c = f.fgColor
    return String(c && 'argb' in c ? c.argb : '')
  }
  // 配色从 闭环系统9.11.pptx 第 2、3 页的统计表里取出来的
  eq('表头底色 = 4F81BD', argb(ws.getRow(4), 1), 'FF4F81BD')
  eq('表头文字白色', ws.getRow(4).getCell(1).font?.color?.argb, 'FFFFFFFF')
  eq('表头加粗', ws.getRow(4).getCell(1).font?.bold, true)
  eq('表头居中', ws.getRow(4).getCell(1).alignment?.horizontal, 'center')
  eq('第1条数据 = B8CCE4', argb(ws.getRow(5), 1), 'FFB8CCE4')
  eq('第2条数据 = DCE6F1', argb(ws.getRow(6), 1), 'FFDCE6F1')
  eq('第3条数据 = B8CCE4（交替）', argb(ws.getRow(7), 1), 'FFB8CCE4')
  eq('数据行居中', ws.getRow(5).getCell(1).alignment?.horizontal, 'center')
  eq('合计行底色 = 4F81BD', argb(ws.getRow(totalRow), 1), 'FF4F81BD')
  eq('网格线是白色', ws.getRow(5).getCell(1).border?.top?.color?.argb, 'FFFFFFFF')

  console.log()
  console.log('='.repeat(60))
  console.log(fail === 0 ? `全部通过（${pass} 项）` : `通过 ${pass} 项，失败 ${fail} 项`)
}

main()
  .catch((e) => {
    console.error('自检脚本出错:', e)
    process.exitCode = 1
  })
  .finally(() => {
    try {
      rmSync(process.env.WB_TEST_DIR ?? '', { recursive: true, force: true })
    } catch {
      /* 清不掉也无所谓 */
    }
  })
