/**
 * 开发辅助：造出模块一导出会给的**两份文件**，以及一份历史存档。
 *
 * 待办页要的是三样：明细（只含工单待执行）、台账（我的部门 + 全部状态）、
 * 历史存档（做同环比）。这些平时是模块一导出时生成的，截图验证时现点一遍太慢，
 * 用这个脚本几秒钟造出来。
 *
 * 用法：
 *   npx esbuild tools/test-source.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/test-source.cjs --alias:electron=./tools/stub-electron.ts
 *   WB_TEST_DIR=<临时目录> node tmp/test-source.cjs
 *
 * 然后跑 `node tools/test-point-source.mjs` 把真实配置指过去和还原。
 */
import { mkdirSync } from 'node:fs'
import * as data from '../src/main/data/session'
import { loadConfig, saveConfig } from '../src/main/store'
import { exportSelected } from '../src/main/excel/export'
import { applyRule, collectRows } from '../src/main/filter/engine'
import { roleRef, type FilterRule } from '../src/shared/filter'
import { createDefaultConfig } from '../src/shared/types'

const FILE = 'C:/Users/user/Desktop/工作台/问题跟踪 - 2026-09-14T171525.803.xlsx'
/** 和 tools/test-point-source.mjs 里的路径必须一致 */
export const OUT = 'tmp/source/我负责的整改中隐患.xlsx'
export const LEDGER_OUT = 'tmp/source/我负责的隐患台账.xlsx'
const RULE = 'builtin-scope-open'

async function main(): Promise<void> {
  mkdirSync('tmp/source', { recursive: true })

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

  // 1) 明细：用户的核心预设（我的部门 + 工单待执行）
  const matched = applyRule(cfg.filterRules[0], collectRows(sheets), ctx)
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: matched.map((r) => r.excelRow) }],
    targetPath: OUT
  })
  console.log(`明细 ${matched.length} 条 → ${OUT}`)

  // 2) 台账：只看部门、不看状态（含已关闭），闭环漏斗要用它
  const ledgerRule: FilterRule = {
    id: 'test-ledger',
    name: '我负责的范围（全部状态）',
    combinator: 'and',
    conditions: [
      { id: 'c1', kind: 'inScope', column: roleRef('rectifyDept'), scopeField: 'rectifyDepts' }
    ]
  }
  const ledger = applyRule(ledgerRule, collectRows(sheets), ctx)
  await exportSelected({
    sourcePath: FILE,
    sheets: [{ name: 'sheet1', headerRow: 1, keepRows: ledger.map((r) => r.excelRow) }],
    targetPath: LEDGER_OUT
  })
  console.log(`台账 ${ledger.length} 条 → ${LEDGER_OUT}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
