/**
 * 开发辅助：跑一次截图。
 *
 * 用法（在项目根目录）：
 *   node tools/shot.mjs <输出png> [选择器链] [要自动导入的xlsx]
 *
 * 选择器链用 | 分隔，按顺序点，用来把界面推到你想要的那一屏。
 * 跑之前会先清掉遗留的 electron 进程——上一个截图进程如果没退干净，
 * 会占着单实例锁，新进程启动后会静默直接退出，看起来像"什么都没发生"。
 */
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync } from 'node:fs'

const [out, clicks = '', importFile = ''] = process.argv.slice(2)
if (!out) {
  console.error('用法: node tools/shot.mjs <输出png> [选择器链] [xlsx路径]')
  process.exit(1)
}

// --- 清掉遗留进程 ---
try {
  const buf = execFileSync('tasklist', ['/v', '/fi', 'imagename eq electron.exe', '/fo', 'csv'], {
    encoding: 'buffer'
  }).toString('binary')
  const pids = [...buf.matchAll(/"electron\.exe","(\d+)"/g)].map((m) => m[1])
  if (pids.length) {
    console.log(`清掉 ${pids.length} 个遗留的 electron 进程`)
    for (const p of pids) {
      try {
        execFileSync('taskkill', ['/F', '/PID', p], { stdio: 'pipe' })
      } catch {
        /* 已经退掉了 */
      }
    }
  }
} catch {
  /* 一个都没有，正好 */
}

if (existsSync(out)) rmSync(out)

const env = { ...process.env, WB_SCREENSHOT: out }
if (clicks) env.WB_SCREENSHOT_CLICK = clicks
if (importFile) env.WB_AUTO_IMPORT = importFile

try {
  // 直接用 node 跑 electron 的 cli.js：spawn 走 npx 在 Windows 上找不到 npx.cmd
  const log = execFileSync(
    process.execPath,
    ['node_modules/electron/cli.js', '.'],
    { encoding: 'utf8', env }
  )
  const lines = log.split('\n').filter((l) => l.trim() && !l.includes('npm notice'))
  for (const l of lines) console.log('  ' + l)
} catch (e) {
  // 子进程非零退出时 stderr 会被包在错误里，照样打出来
  if (e.stdout) console.log(String(e.stdout))
  if (e.stderr) console.error(String(e.stderr))
  console.error('启动结束（非零退出）:', e.message)
}

if (existsSync(out)) {
  console.log(`✓ 截图已生成: ${out}`)
} else {
  console.error('✗ 没有生成截图，检查上面的输出')
  process.exitCode = 1
}
