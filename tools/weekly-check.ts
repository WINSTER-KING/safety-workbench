/**
 * 开发期自检：周报（一次生成 4 页）。
 *
 * 第 1 页 HSE 监督助手 + 第 2 页重点隐患 + 第 3、4 页按责任人/按部门，
 * 一次 generateWeekly 全出来——不能再分「先第 1 页、再 2–4 页」。
 *
 * 用法（在项目根目录跑）：
 *   npx esbuild tools/weekly-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/weekly-check.cjs --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=tmp node tmp/weekly-check.cjs
 */
import { existsSync, mkdirSync } from 'node:fs'
import ExcelJS from 'exceljs'
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { exportSelected } from '../src/main/excel/export'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { createDefaultConfig } from '../src/shared/types'
import { generateWeekly, prepare, prepareSupervision } from '../src/main/ppt/generate'
import { computeSupervisionTotals } from '../src/shared/ppt'

const FILE = 'C:/Users/user/Desktop/工作台/问题跟踪 - 2026-09-14T171525.803.xlsx'
/** 重点隐患跟踪（用户手动上传的那份） */
const KEY = 'C:/Users/user/Desktop/工作台/重点隐患跟踪-20260909.xlsx'
const DIR = process.env.WB_TEST_DIR ?? 'tmp'
const EXPORTED = `${DIR}/我负责的整改中隐患.xlsx`
const RULE = 'builtin-scope-open'
mkdirSync(DIR, { recursive: true })

/** 真实监督台账（E 盘插着就用它）；没插就自己造一份最小的 */
const REAL_LEDGER = 'E:/监督台账 (5).xlsx'
const LEDGER = `${DIR}/监督台账-自检.xlsx`

async function makeLedger(): Promise<void> {
  const wb = new ExcelJS.Workbook()
  const ws = wb.addWorksheet('监督记录统计表')
  ws.addRow(['监督机构', '问题或隐患描述', '整改期限', '问题类型', '整改人', '问题状态'])
  ws.addRow(['示例单位', '自检1', '2026-12-01', '生产问题', '张三', '已提交'])
  ws.addRow(['示例单位', '自检2', '2026-12-30', '施工问题', '李四', '已提交'])
  ws.addRow(['示例单位', '自检3', '2026-12-01', '生产问题', '李四', '已提交'])
  ws.addRow(['示例单位', '自检4', '', '施工问题', '王五', '已提交'])
  ws.addRow(['示例单位', '自检5', '2026-12-01', '生产问题', '赵六', '已二级复验'])
  await wb.xlsx.writeFile(LEDGER)
}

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
    console.log(`  ✗ ${label}：实际 ${a}，期望 ${e}`)
  }
}

async function main(): Promise<void> {
  const cfg = createDefaultConfig()
  cfg.filterRules = cfg.filterRules.filter((r) => r.id === RULE)
  await saveConfig(cfg)
  await loadConfig(true)

  console.log('【1】准备：按模块一的规则导出一份数据来源')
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

  console.log()
  console.log('【2】手填总数 + 台账待整改 → 已整改 / 整改率')
  const t = computeSupervisionTotals('4836', 299)
  eq('已整改 = 4836 − 299', t?.rectified, 4537)
  eq('整改率（四舍五入）', t?.rate, '94%')
  eq('总数比待整改还少 → 拒绝', computeSupervisionTotals('100', 299), 'null')
  eq('不是数字 → 拒绝', computeSupervisionTotals('abc', 299), 'null')

  console.log()
  console.log('【3】一次生成 4 页')
  let ledger = LEDGER
  if (existsSync(REAL_LEDGER)) {
    ledger = REAL_LEDGER
    console.log('  用真实台账：' + ledger)
  } else {
    await makeLedger()
    console.log('  用造的小台账：' + ledger)
  }
  const sup = await prepareSupervision(ledger)
  console.log(`  待整改 ${sup.pending} / 超期 ${sup.overdue}（生产 ${sup.overdueProd} 施工 ${sup.overdueConstr}）/ 图上 ${sup.byPerson.length} 人`)
  const prepared = await prepare(KEY)
  const out = `${DIR}/周报-自检.pptx`
  const r = await generateWeekly({
    ledgerPath: ledger,
    keyFilePath: KEY,
    templatePath: null,
    outputPath: out,
    manualTotal: '4836'
  })
  eq('生成成功', r.ok, true)
  eq('页数', r.pages?.length, 4)
  eq('第 1 页：换掉 7 个数字', r.pages?.[0].numbers, 7)
  eq('第 1 页：图表点数 = 图上人数', r.pages?.[0].chartPoints, sup.byPerson.length)
  eq('第 2 页：表格行数 = 留下的隐患条数', r.pages?.[1].tableRows, prepared.rows.length)
  eq('第 3 页：图表点 = 按责任人分组数', r.pages?.[2].chartPoints, prepared.page2.length)
  eq('第 4 页：图表点 = 按部门分组数', r.pages?.[3].chartPoints, prepared.page3.length)
  eq('四页都没报错', (r.pages ?? []).every((p) => p.ok), true)

  console.log()
  console.log(`结果：通过 ${pass}，失败 ${fail}`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
