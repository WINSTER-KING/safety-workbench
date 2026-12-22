/**
 * 开发期自检：待办首页 + 历史存档。
 *
 * 这一页算的是用户要拿去汇报的数字，静默算错比报错危险得多——
 * 所以拿真实台账跑一遍，把关键数字钉死。
 *
 * 用法：
 *   npx esbuild tools/todo-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/todo-check.cjs --alias:electron=./tools/stub-electron.js \
 *     --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=<测试目录> node tmp/todo-check.cjs
 */
import { existsSync, mkdirSync } from 'node:fs'
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { exportSelected } from '../src/main/excel/export'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { roleRef, type FilterRule } from '../src/shared/filter'
import { createDefaultConfig } from '../src/shared/types'
import { buildSnapshot } from '../src/main/archive/build'
import { listSnapshots, writeSnapshot } from '../src/main/archive/state'
import { buildTodoHome } from '../src/main/todo/build'

const FILE = 'C:/Users/user/Desktop/工作台/问题跟踪 - 2026-09-14T171525.803.xlsx'
const DIR = process.env.WB_TEST_DIR ?? 'tmp'
const DETAIL = `${DIR}/明细.xlsx`
const LEDGER = `${DIR}/台账.xlsx`
const RULE = 'builtin-scope-open'

mkdirSync(DIR, { recursive: true })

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

function group(list: { name: string; count: number }[], name: string): number {
  return list.find((g) => g.name === name)?.count ?? 0
}

async function main(): Promise<void> {
  // ---- 准备两份导出文件（和模块一导出时给的一样） ----------------------
  const cfg = createDefaultConfig()
  cfg.filterRules = cfg.filterRules.filter((r) => r.id === RULE)
  await saveConfig(cfg)
  await loadConfig(true)

  await data.importFile(FILE)
  const sheets = data.enabledSheets()
  const ctx = {
    columnMapping: cfg.columnMapping,
    scope: cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId) ?? null
  }

  const detail = applyRule(cfg.filterRules[0], collectRows(sheets), ctx)
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: detail.map((r) => r.excelRow) }],
    targetPath: DETAIL
  })

  const ledgerRule: FilterRule = {
    id: 'check-ledger',
    name: '我负责的范围（全部状态）',
    combinator: 'and',
    conditions: [
      { id: 'c1', kind: 'inScope', column: roleRef('rectifyDept'), scopeField: 'rectifyDepts' }
    ]
  }
  const ledgerRows = applyRule(ledgerRule, collectRows(sheets), ctx)
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: ledgerRows.map((r) => r.excelRow) }],
    targetPath: LEDGER
  })

  console.log('【1】没配数据来源时要明确提示，不能给个空页面')
  await saveConfig({ ...(await loadConfig()), lastFilterExport: null, lastScopeLedger: null })
  await loadConfig(true)
  const none = await buildTodoHome()
  ok('有 problem 说明', !!none.problem, none.problem?.split('\n')[0])
  eq('待办清单为空', none.todos.length, 0)

  console.log()
  console.log('【2】只有明细、没有台账时：待办照常，漏斗说明缺什么')
  const at = new Date().toISOString()
  await saveConfig({
    ...(await loadConfig()),
    lastFilterExport: { path: DETAIL, at, ruleName: '我负责的整改中隐患', rows: detail.length },
    lastScopeLedger: null
  })
  await loadConfig(true)
  const noLedger = await buildTodoHome()
  ok('待办清单算出来了', noLedger.todos.length > 0, `${noLedger.todos.length} 条`)
  eq('漏斗为空', noLedger.funnel.length, 0)
  ok('说明指向台账', (noLedger.problem ?? '').includes('台账'), noLedger.problem?.slice(0, 30))

  console.log()
  console.log('【3】两份都齐了')
  await saveConfig({
    ...(await loadConfig()),
    lastScopeLedger: { path: LEDGER, at, ruleName: '我负责的范围（全部状态）', rows: ledgerRows.length }
  })
  await loadConfig(true)
  const home = await buildTodoHome()
  ok('没有 problem', !home.problem)
  eq('待办条数 = 明细行数', home.todos.length, detail.length)
  eq('台账条数 = 我负责的全部状态', home.funnel.reduce((n, g) => n + g.count, 0), ledgerRows.length)

  console.log()
  console.log('【4】超期分级')
  const overdue = home.todos.filter((t) => t.daysLeft < 0)
  const today = home.todos.filter((t) => t.daysLeft === 0)
  eq('已超期（含超期7天以上）', group(home.levels, '已超期') + group(home.levels, '超期 7 天以上'), overdue.length)
  eq('今天到期', group(home.levels, '今天到期'), today.length)
  eq('各档加起来 = 待办总数', home.levels.reduce((n, l) => n + l.count, 0), home.todos.length)
  ok(
    '待办按紧急度升序排（最急的在最前）',
    home.todos.every((t, i, arr) => i === 0 || arr[i - 1].daysLeft <= t.daysLeft)
  )

  console.log()
  console.log('【5】闭环漏斗读的是台账，不是那份只有待执行的明细')
  ok(
    '漏斗里有已关闭的记录',
    home.funnel.some((g) => g.name.includes('关闭')),
    home.funnel.map((g) => `${g.name}${g.count}`).join('、')
  )
  ok('漏斗总条数明显多于明细', home.funnel.reduce((n, g) => n + g.count, 0) > detail.length)

  console.log()
  console.log('【6】指标')
  const closed = home.funnel.filter((g) => g.name.includes('关闭')).reduce((n, g) => n + g.count, 0)
  const total = home.funnel.reduce((n, g) => n + g.count, 0)
  eq('闭环率 = 已关闭 / 台账总数', home.kpis.find((k) => k.key === 'closedRate')?.display, `${((closed / total) * 100).toFixed(0)}%`)
  eq('已超期指标 = 超期条数', home.kpis.find((k) => k.key === 'overdue')?.display, `${overdue.length} 条`)
  eq(
    '平均超期 = 超期天数均值',
    home.kpis.find((k) => k.key === 'avgOverdue')?.display,
    `${(overdue.reduce((a, t) => a + -t.daysLeft, 0) / overdue.length).toFixed(1)} 天`
  )
  ok(
    '**没有历史时环比留空，不拿 0 冒充**',
    home.kpis.every((k) => k.delta === null),
    home.archiveNote
  )

  console.log()
  console.log('【6b】整改指标（按期整改率 / 平均整改天数）')
  // 这两项要有值：实测已关闭的 493 条**全部**填了实际整改时间，
  // 所以算不出来才是异常
  const onTime = home.kpis.find((k) => k.key === 'onTimeRate')
  const span = home.kpis.find((k) => k.key === 'avgRepairDays')
  ok('有按期整改率', onTime != null && onTime.display !== '—', onTime?.display)
  ok('按期整改率在 0~100 之间', onTime != null && /^\d+%$/.test(onTime.display) && Number(onTime.display.slice(0, -1)) <= 100)
  ok('有平均整改天数', span != null && span.display !== '—', span?.display)
  ok('平均整改天数为正', span != null && parseFloat(span.display) > 0)
  ok('两项指标的方向都是「越大越好/越小越好」都对上', onTime?.betterWhen === 'higher' && span?.betterWhen === 'lower')

  console.log()
  console.log('【7】历史存档')
  eq('一开始没有存档', (await listSnapshots()).length, 0)
  const snap = buildSnapshot({
    at,
    sourceFile: '明细.xlsx',
    ruleName: '我负责的整改中隐患',
    pending: detail.length,
    ledgerRows
  })
  const file = await writeSnapshot(snap)
  ok('写出一份', existsSync(file), file)
  const list = await listSnapshots()
  eq('能读回来', list.length, 1)
  eq('快照里的台账条数', list[0].snapshot.ledger, ledgerRows.length)
  eq('快照里的各状态之和 = 台账条数', list[0].snapshot.byStatus.reduce((n, g) => n + g.count, 0), ledgerRows.length)

  console.log()
  console.log('【8】同一天的存档不做环比')
  await saveConfig({
    ...(await loadConfig()),
    lastFilterExport: { path: DETAIL, at: new Date().toISOString(), ruleName: '我负责的整改中隐患', rows: detail.length }
  })
  await loadConfig(true)
  const sameDay = await buildTodoHome()
  ok('当天导过之后仍然不环比', sameDay.kpis.every((k) => k.delta === null), sameDay.archiveNote)

  console.log()
  console.log(`结果：通过 ${pass}，失败 ${fail}`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
