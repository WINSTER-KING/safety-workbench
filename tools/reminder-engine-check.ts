/**
 * 开发期自检：提醒中心的端到端逻辑。
 * 把真实的隐患表喂进去，看提醒项、排期、汇总、免打扰判断对不对。
 *
 * 用法：
 *   npx esbuild tools/reminder-engine-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/reminder-engine-check.cjs --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=<测试目录> node tmp/reminder-engine-check.cjs
 */
import { mkdirSync, rmSync } from 'node:fs'
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { buildMatches } from '../src/main/reminder/items'
import { buildSummary, inDnd, rebuild } from '../src/main/reminder/engine'
import { createDefaultConfig } from '../src/shared/types'
import { createDefaultReminderRules } from '../src/shared/reminder'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { exportSelected } from '../src/main/excel/export'
import { clearState, loadState, markFired } from '../src/main/reminder/state'
import { advanceKey } from '../src/shared/reminder'

const FILE =
  'C:\\Users\\user\\Desktop\\工作台\\问题跟踪 - 2026-09-14T171525.803.xlsx'

/** 自检产物放这儿。**别用 '.' 当默认值**——
 *  那样跑一次就把测试文件丢进项目根目录了。 */
const DIR = process.env.WB_TEST_DIR ?? 'tmp'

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

async function main(): Promise<void> {
  // --- 准备：写一份带范围的配置 ---
  const cfg = createDefaultConfig()
  cfg.scope = {
    activeId: 'scheme-dazhou',
    schemes: [
      {
        id: 'scheme-dazhou',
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
    ]
  }
  cfg.columnMapping['status'] = '问题状态'
  cfg.columnMapping['rectifyDept'] = '整改部门'
  cfg.columnMapping['deadline'] = '整改期限'
  cfg.columnMapping['description'] = '问题描述'
  cfg.columnMapping['rectifier'] = '整改人'
  await saveConfig(cfg)
  await loadConfig(true)
  await clearState()

  console.log('【1】导入数据')
  const state = await data.importFile(FILE)
  eq('工作表数', state.sheets.length, 1)
  eq('数据行数', state.totalRows, 1441)

  // 提醒的基础数据是「隐患筛选」导出的文件，所以先造一份出来
  const matched = applyRule(cfg.filterRules[0], collectRows(data.enabledSheets()), {
    columnMapping: cfg.columnMapping,
    scope: cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId) ?? null
  })
  // FILE 是**反斜杠**路径，这里的正则必须两种分隔符都认。
  // 原来只写了 [^/]，路径里一个正斜杠都没有，于是把整个路径都当成文件名替换掉，
  // 只剩一个光杆文件名 —— 结果文件落到「当前目录」，也就是项目根目录去了。
  const exported = `${DIR}/reminder-src.xlsx`
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: matched.map((x) => x.excelRow) }],
    targetPath: exported
  })
  const cfg2 = await loadConfig()
  const lastFilterExport = {
    path: exported,
    at: new Date().toISOString(),
    ruleName: '',
    rows: matched.length
  }
  await saveConfig({ ...cfg2, lastFilterExport })
  // 后面几步还会 saveConfig(cfg)，把这份基础配置也带上，
  // 否则会把 lastFilterExport 覆盖掉，提醒项就全没了
  cfg.lastFilterExport = lastFilterExport
  await loadConfig(true)

  console.log()
  console.log('【2】按规则生成提醒项')
  const matches = await buildMatches()
  eq('规则条数', matches.length, 1)
  eq('规则名', matches[0].rule.name, '我负责的隐患到期提醒')
  const itemCount = matches[0].items.length
  eq('命中「我负责的整改中隐患」且有整改期限的条数', itemCount, 77)
  ok('没有 problem 提示', !matches[0].problem)

  const first = matches[0].items[0]
  ok('提醒项有标题', first.title.length > 0, `「${first.title.slice(0, 18)}…」`)
  ok('提醒项有事件时间', !!Date.parse(first.anchor), first.anchor.slice(0, 10))
  ok('来源标了行号', first.source.includes('第'), first.source)
  ok('打上了补充字段', first.extra.length > 0, first.extra.map((e) => e.label).join('/'))

  console.log()
  console.log('【3】排期')
  await rebuild()
  const now = new Date()
  console.log(`      今天 ${now.toISOString().slice(0, 10)}`)

  console.log()
  console.log('【4】每日汇总')
  const s = await buildSummary(now)
  ok('汇总能算出来', s.todayCount >= 0 && s.weekCount >= 0,
    `今天 ${s.todayCount} 条 / 未来7天 ${s.weekCount} 条`)
  ok('未来 7 天 ≥ 今天', s.weekCount >= s.todayCount)

  console.log()
  console.log('【5】免打扰时段判断')
  cfg.reminderSettings.dndEnabled = false
  await saveConfig(cfg)
  await loadConfig(true)
  eq('未启用时永远不在免打扰', inDnd(new Date(2026, 8, 16, 22, 0)), false)

  cfg.reminderSettings.dndEnabled = true
  cfg.reminderSettings.dndStart = '18:00'
  cfg.reminderSettings.dndEnd = '08:30'
  await saveConfig(cfg)
  await loadConfig(true)
  eq('22:00 在免打扰内（跨午夜）', inDnd(new Date(2026, 8, 16, 22, 0)), true)
  eq('03:00 在免打扰内（跨午夜后半段）', inDnd(new Date(2026, 8, 16, 3, 0)), true)
  eq('12:00 不在免打扰内', inDnd(new Date(2026, 8, 16, 12, 0)), false)
  eq('08:30 刚好结束，不在内', inDnd(new Date(2026, 8, 16, 8, 30)), false)
  eq('18:00 刚好开始，在内', inDnd(new Date(2026, 8, 16, 18, 0)), true)

  cfg.reminderSettings.dndStart = '09:00'
  cfg.reminderSettings.dndEnd = '17:00'
  await saveConfig(cfg)
  await loadConfig(true)
  eq('不跨午夜：10:00 在内', inDnd(new Date(2026, 8, 16, 10, 0)), true)
  eq('不跨午夜：20:00 不在内', inDnd(new Date(2026, 8, 16, 20, 0)), false)

  console.log()
  console.log('【6】去重记录')
  cfg.reminderSettings.dndEnabled = false
  await saveConfig(cfg)
  await loadConfig(true)

  const before = (await loadState()).fired.length
  await markFired(first.key, advanceKey({ month: 0, day: 7, hour: 0, minute: 0 }))
  const after1 = (await loadState()).fired.length
  await markFired(first.key, advanceKey({ month: 0, day: 7, hour: 0, minute: 0 }))
  const after2 = (await loadState()).fired.length
  eq('第一次记录写入', after1, before + 1)
  eq('同一条同提前量不重复记', after2, after1)

  console.log()
  console.log('【7】已处理的隐患不再生成提醒项')
  const { markHandled } = await import('../src/main/reminder/state')
  await markHandled(first.key, true)
  const afterHandled = await buildMatches()
  eq('处理掉一条后提醒项少 1 条', afterHandled[0].items.length, itemCount - 1)

  await markHandled(first.key, false)
  const restored = await buildMatches()
  eq('取消处理后恢复', restored[0].items.length, itemCount)

  console.log()
  console.log('【8】错过的提醒：记下来 → 界面上高亮 → 人工确认后取消')
  const { recordMissed, acknowledgeMissed, acknowledgeAllMissed } = await import(
    '../src/main/reminder/state'
  )
  const { buildReminderRows, buildOverview } = await import('../src/main/reminder/engine')

  const missedAt = new Date(now.getTime() - 3 * 86400000) // 三天前该弹没弹
  await recordMissed({
    key: first.key,
    advance: '0:7:0:0',
    advanceLabel: '提前7天',
    fireAt: missedAt.toISOString(),
    occurrence: first.anchor,
    title: first.title,
    note: first.note,
    source: first.source,
    recordedAt: now.toISOString()
  })

  const rows = await buildReminderRows()
  eq('清单行数 = 提醒项数', rows.length, itemCount)
  const missRow = rows.find((r) => r.key === first.key)
  ok('漏掉的那行被标记出来', !!missRow && missRow.missed.length > 0,
    missRow?.missed.map((m) => m.advanceLabel).join('/') ?? '')
  eq('漏掉的行排在最前面', rows[0].key, first.key)
  ok('漏掉的行带着本该弹的时刻', !!missRow && !!Date.parse(missRow.missed[0].fireAt))

  let ov = await buildOverview()
  eq('概览里的漏掉条数', ov.missedCount, 1)
  eq('概览里的总数', ov.total, itemCount)
  ok('概览能报出今天到期和已过期', ov.dueToday >= 0 && ov.overdue >= 0,
    `今天到期 ${ov.dueToday}，已过期 ${ov.overdue}`)

  await acknowledgeMissed(first.key, '0:7:0:0')
  const afterAck = await buildReminderRows()
  const ackRow = afterAck.find((r) => r.key === first.key)
  eq('确认后这一行不再高亮', ackRow?.missed.length, 0)
  ov = await buildOverview()
  eq('概览里的漏掉条数归零', ov.missedCount, 0)

  // 再来一遍，测"全部确认"
  await recordMissed({
    key: first.key,
    advance: '0:1:0:0',
    advanceLabel: '提前1天',
    fireAt: missedAt.toISOString(),
    occurrence: first.anchor,
    title: first.title,
    note: first.note,
    source: first.source,
    recordedAt: now.toISOString()
  })
  await recordMissed({
    key: rows[1].key,
    advance: '0:7:0:0',
    advanceLabel: '提前7天',
    fireAt: missedAt.toISOString(),
    occurrence: rows[1].anchor,
    title: rows[1].title,
    note: rows[1].note,
    source: rows[1].source,
    recordedAt: now.toISOString()
  })
  eq('两条漏掉', (await buildOverview()).missedCount, 2)
  await acknowledgeAllMissed()
  eq('全部确认后归零', (await buildOverview()).missedCount, 0)

  console.log()
  console.log('【9】重复的错过记录不会重复计')
  const one = {
    key: first.key,
    advance: '0:7:0:0',
    advanceLabel: '提前7天',
    fireAt: missedAt.toISOString(),
    occurrence: first.anchor,
    title: first.title,
    note: first.note,
    source: first.source,
    recordedAt: now.toISOString()
  }
  await recordMissed(one)
  await recordMissed(one)
  eq('同一条同提前量只记一次', (await buildOverview()).missedCount, 1)
  await acknowledgeAllMissed()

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
    // 清掉测试用的配置文件，别污染真实数据
    try {
      rmSync(process.env.WB_TEST_DIR ?? '', { recursive: true, force: true })
    } catch {
      /* 清不掉也无所谓 */
    }
  })
