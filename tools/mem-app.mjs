/**
 * 量整个程序在系统里的实际内存占用（主进程 + 渲染 + GPU + 工具进程）。
 *
 * 先起一个 electron 进程，等它稳定下来再反复采样，取稳定后的值。
 * 用法：node tmp/mem-app.mjs [采样轮数]
 */
import { execFileSync, spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'

const ROUNDS = Number(process.argv[2] ?? 4)

// 先把遗留的 electron 清掉，否则单实例锁会让新进程直接退出
try {
  const buf = execFileSync('tasklist', ['/v', '/fi', 'imagename eq electron.exe', '/fo', 'csv'], {
    encoding: 'buffer'
  }).toString('binary')
  for (const m of buf.matchAll(/"electron\.exe","(\d+)"/g)) {
    try {
      execFileSync('taskkill', ['/F', '/PID', m[1]], { stdio: 'pipe' })
    } catch {
      /* 已经退掉了 */
    }
  }
} catch {
  /* 一个都没有 */
}

const child = spawn(process.execPath, ['node_modules/electron/cli.js', '.'], {
  stdio: 'ignore',
  detached: false
})

/** 每个 electron.exe 的内存（KB） */
function sample() {
  const buf = execFileSync(
    'tasklist',
    ['/fi', 'imagename eq electron.exe', '/fo', 'csv', '/nh'],
    { encoding: 'buffer' }
  ).toString('binary')
  const rows = []
  for (const line of buf.split(/\r?\n/)) {
    const cols = line.match(/"([^"]*)"/g)
    if (!cols || cols.length < 5) continue
    const mem = cols[4].replace(/[",\s]/g, '').replace(/[^\d]/g, '')
    if (mem) rows.push(Number(mem))
  }
  return rows
}

let samples = []
for (let i = 0; i < ROUNDS + 2; i++) {
  await sleep(i === 0 ? 12000 : 5000)
  const rows = sample()
  if (rows.length) {
    samples.push(rows)
    const total = rows.reduce((a, b) => a + b, 0)
    console.log(
      `第 ${i + 1} 次采样：${rows.length} 个进程，合计 ${(total / 1024).toFixed(0)} MB ` +
        `（${rows.map((r) => (r / 1024).toFixed(0)).join(' + ')}）`
    )
  }
}

// 丢掉前两次（还在启动/预热），取后面的平均
const stable = samples.slice(2)
if (stable.length) {
  const avg = stable.reduce((a, rows) => a + rows.reduce((x, y) => x + y, 0), 0) / stable.length
  console.log(`\n稳定后合计约 ${(avg / 1024).toFixed(0)} MB（${stable.length} 次采样平均）`)
}

child.kill()
try {
  execFileSync('taskkill', ['/F', '/IM', 'electron.exe'], { stdio: 'pipe' })
} catch {
  /* 已经退掉了 */
}
