/**
 * 开发辅助：把真实配置的数据来源指向测试文件（明细 + 台账），或还原回去。
 *
 * 和 tools/test-source.ts 配套：先用那个造出文件，再用这个把配置指过去。
 *
 * 用法（在项目根目录）：
 *   node tools/test-point-source.mjs             指过去
 *   node tools/test-point-source.mjs --restore    还原成 null
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const CONFIG = join(
  process.env.APPDATA ?? join(process.env.USERPROFILE ?? '', 'AppData', 'Roaming'),
  'safety-workbench',
  'config.json'
)
/** 必须和 tools/test-source.ts 里的两个 OUT 一致 */
const SOURCE = 'tmp/source/我负责的整改中隐患.xlsx'
const LEDGER = 'tmp/source/我负责的隐患台账.xlsx'

const cfg = JSON.parse(readFileSync(CONFIG, 'utf8'))
const at = new Date().toISOString()

if (process.argv.includes('--restore')) {
  cfg.lastFilterExport = null
  cfg.lastScopeLedger = null
  console.log('两个数据来源都已还原为 null')
} else {
  for (const p of [SOURCE, LEDGER]) {
    if (!existsSync(p)) {
      console.error(`测试文件不存在：${p}`)
      console.error('先跑 tools/test-source.ts 把文件造出来。')
      process.exit(1)
    }
  }
  cfg.lastFilterExport = { path: SOURCE, at, ruleName: '我负责的整改中隐患', rows: 77 }
  cfg.lastScopeLedger = {
    path: LEDGER,
    at,
    ruleName: '我负责的范围（全部状态）',
    rows: 0
  }
  console.log('已指向：')
  console.log('  明细：', SOURCE)
  console.log('  台账：', LEDGER)
}

writeFileSync(CONFIG, JSON.stringify(cfg, null, 2), 'utf8')
