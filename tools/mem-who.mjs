/**
 * 把当前所有 electron 进程的类型和内存列出来，认出那多出来的一个是干嘛的。
 * 用法：先让程序跑起来，再 node tmp/mem-who.mjs
 */
import { execFileSync } from 'node:child_process'

function ps(script) {
  return execFileSync(
    'powershell',
    ['-NoProfile', '-NonInteractive', '-Command', script],
    { encoding: 'utf8' }
  )
}

const out = ps(
  "Get-CimInstance Win32_Process -Filter \"name='electron.exe'\" | " +
    "Select-Object ProcessId,ParentProcessId,WorkingSetSize,CommandLine | ConvertTo-Json -Compress"
)

let rows = JSON.parse(out)
if (!Array.isArray(rows)) rows = [rows]
rows.sort((a, b) => b.WorkingSetSize - a.WorkingSetSize)

console.log(`共 ${rows.length} 个 electron 进程\n`)
for (const r of rows) {
  const cmd = r.CommandLine ?? ''
  // 只留能说明身份的那部分
  const tag =
    cmd.match(/--type=([\w-]+)/)?.[1] ??
    (cmd.includes('\\out\\') || cmd.includes('/.') ? 'main' : '(无 --type)')
  const extra = cmd.match(/--(utility-sub-type|renderer-client-id|no-sandbox|in-process-gpu)=?[\w.-]*/g)
  console.log(
    `PID ${String(r.ProcessId).padEnd(7)} 父 ${String(r.ParentProcessId).padEnd(7)}` +
      `${(r.WorkingSetSize / 1024 / 1024).toFixed(0).padStart(5)} MB  type=${tag}` +
      (extra ? `  ${extra.join(' ')}` : '')
  )
  const tail = cmd.length > 240 ? cmd.slice(0, 240) + '…' : cmd
  console.log(`        ${tail}\n`)
}
