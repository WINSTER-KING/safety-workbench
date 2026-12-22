/**
 * 开发期自检：提醒中心的数据来源必须是「隐患筛选」导出的文件。
 *
 * 之前这里读的是内存里导入的**原始台账**——用户会收到范围外、已关闭的
 * 隐患的提醒。这类静默偏差比报错危险，所以专门盯住。
 *
 * 用法：
 *   npx esbuild tools/reminder-source-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/rc-check.cjs --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=<测试目录> node tmp/rc-check.cjs
 */
import { rmSync } from 'node:fs'
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { exportSelected } from '../src/main/excel/export'
import { buildMatches } from '../src/main/reminder/items'
import { createDefaultConfig } from '../src/shared/types'

const FILE = 'C:/Users/user/Desktop/工作台/问题跟踪 - 2026-09-14T171525.803.xlsx'
const DIR = process.env.WB_TEST_DIR ?? '.'
const EXPORTED = DIR + '/我负责的整改中隐患.xlsx'
const RULE = 'builtin-scope-open'

let pass = 0
let fail = 0
function eq(l: string, a: unknown, e: unknown): void {
  if (String(a) === String(e)) { pass++; console.log('  ✓ ' + l) }
  else { fail++; console.log('  ✗ ' + l + '\n      实际 ' + a + '\n      期望 ' + e) }
}
function ok(l: string, c: boolean, d = ''): void {
  if (c) { pass++; console.log('  ✓ ' + l + (d ? '  ' + d : '')) }
  else { fail++; console.log('  ✗ ' + l + (d ? '  ' + d : '')) }
}

async function main(): Promise<void> {
  const cfg = createDefaultConfig()
  cfg.filterRules = cfg.filterRules.filter((r) => r.id === RULE)
  await saveConfig(cfg)
  await loadConfig(true)

  console.log('【1】还没导出过文件时，提醒不该有任何数据')
  await data.importFile(FILE) // 模拟自动载入的原始台账
  let matches = await buildMatches()
  eq('不生成任何提醒项', matches[0].items.length, 0)
  ok('给出提示', !!matches[0].problem, matches[0].problem?.slice(0, 30))

  console.log()
  console.log('【2】导出模块一的文件后，提醒只覆盖筛出来的那批')
  const rule = cfg.filterRules[0]
  const matched = applyRule(rule, collectRows(data.enabledSheets()), {
    columnMapping: cfg.columnMapping,
    scope: cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId) ?? null
  })
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: matched.map((r) => r.excelRow) }],
    targetPath: EXPORTED
  })
  const cfg2 = await loadConfig()
  await saveConfig({
    ...cfg2,
    lastFilterExport: { path: EXPORTED, at: new Date().toISOString(), ruleName: rule.name, rows: matched.length }
  })
  await loadConfig(true)

  matches = await buildMatches()
  eq('提醒项条数 = 筛选结果', matches[0].items.length, 77)
  ok('远远小于原始台账（说明没读内存里的全部数据）', matches[0].items.length < 200,
    matches[0].items.length + ' vs 台账 1441')
  eq('没有 problem', matches[0].problem ?? '(无)', '(无)')
  ok('提醒项带来源行号', matches[0].items[0].source.includes('第'), matches[0].items[0].source)

  console.log()
  console.log('【3】文件找不到时要提示去跑模块一')
  const cfg3 = await loadConfig()
  await saveConfig({ ...cfg3, lastFilterExport: { path: DIR + '/不存在.xlsx', at: new Date().toISOString(), ruleName: '', rows: 0 } })
  await loadConfig(true)
  matches = await buildMatches()
  eq('不生成提醒项', matches[0].items.length, 0)
  ok('提示里点名「隐患筛选」', (matches[0].problem ?? '').includes('隐患筛选'), matches[0].problem?.split('\n')[0])

  console.log()
  console.log('='.repeat(58))
  console.log(fail === 0 ? '全部通过（' + pass + ' 项）' : '通过 ' + pass + ' 项，失败 ' + fail + ' 项')
}

main().catch((e) => { console.error(e); process.exitCode = 1 }).finally(() => {
  try { rmSync(process.env.WB_TEST_DIR ?? '', { recursive: true, force: true }) } catch { /* 忽略 */ }
})
