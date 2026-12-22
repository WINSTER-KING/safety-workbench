import { app } from 'electron'
import { appendFileSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

/**
 * 运行日志落盘。
 *
 * 打包后用户手上没有控制台窗口，出了问题什么都看不到——历史上发生过什么
 * （配置被外部改过、数据源自动载入失败、界面渲染进程崩了）只能靠这份日志。
 * 「设置中心 → 生成诊断报告」会把它一起打包进去。
 *
 * 做法是**给 console 挂一层**，写到文件的同时照旧打到控制台，
 * 这样已有的那些 console.log 一行都不用改。
 *
 * **必须同步写。** 一开始用的是 createWriteStream，结果是：程序闪退时
 * 缓冲区里最后几行全丢了——恰恰是最想看的那几行。排查「点一下就没」这类
 * 问题时，日志的价值全在最后一行，所以宁可慢一点也要 write-through。
 */

/** 保留最近多少天的日志；再早的自动清掉，免得目录无限长 */
const KEEP_DAYS = 7

let dir = ''
/** 防止"写日志"本身又触发一次 console，转成死循环 */
let writing = false

function stamp(): string {
  const d = new Date()
  const p = (n: number, w = 2): string => String(n).padStart(w, '0')
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ` +
    `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}`
  )
}

function format(args: unknown[]): string {
  return args
    .map((a) => {
      if (typeof a === 'string') return a
      if (a instanceof Error) return a.stack ?? a.message
      try {
        return JSON.stringify(a)
      } catch {
        return String(a)
      }
    })
    .join(' ')
}

/** 直接写文件，不走缓冲。崩溃路径上也调它，所以不能依赖任何异步设施。 */
export function writeLine(level: string, args: unknown[]): void {
  if (!dir || writing) return
  writing = true
  try {
    const line = `${stamp()}${level ? ` [${level}]` : ''} ${format(args)}\n`
    appendFileSync(todayLogPath() as string, line, 'utf-8')
  } catch {
    // 日志写不进去也不能连累主流程
  } finally {
    writing = false
  }
}

/** 把 console 的输出同时写一份到文件。只能调一次。 */
export function initLog(): string {
  dir = join(app.getPath('userData'), 'logs')
  mkdirSync(dir, { recursive: true })

  const base = {
    log: console.log.bind(console),
    error: console.error.bind(console),
    warn: console.warn.bind(console)
  }
  console.log = (...a: unknown[]): void => {
    writeLine('', a)
    base.log(...a)
  }
  console.error = (...a: unknown[]): void => {
    writeLine('错误', a)
    base.error(...a)
  }
  console.warn = (...a: unknown[]): void => {
    writeLine('警告', a)
    base.warn(...a)
  }

  prune()
  console.log(`[日志] 写入 ${getLogDir()}`)
  return dir
}

/**
 * 装崩溃记录。
 *
 * 闪退最难查的地方是"什么都没留下"。这几条兜住能兜的：
 *   - uncaughtException / unhandledRejection：主进程自己的异常
 *   - child-process-gone：GPU / 渲染 / 工具进程没了，**原因会写清楚**
 *     （用户的闪退就是 GPU 一路带崩的，之前这条没有，等于瞎猜）
 *   - 正常退出也记一行，好把"正常关掉"和"突然没了"区分开
 */
export function installCrashHandlers(): void {
  process.on('uncaughtException', (err) => {
    writeLine('崩溃', ['主进程未捕获异常：', err])
  })
  process.on('unhandledRejection', (reason) => {
    writeLine('崩溃', ['未处理的 Promise 拒绝：', reason])
  })
  app.on('child-process-gone', (_e, details) => {
    writeLine('崩溃', [
      `子进程没了：${details.type}` +
        (details.serviceName ? `/${details.serviceName}` : '') +
        `　原因=${details.reason}　退出码=${details.exitCode}`
    ])
  })
  // 正常退出也留个记号，否则日志的结尾永远是上一次操作，看不出是关掉了还是崩了
  app.on('will-quit', () => {
    writeLine('', ['程序正常退出'])
  })
}

export function getLogDir(): string {
  return dir
}

/** 当天的日志文件路径；还没初始化时返回 null */
export function todayLogPath(): string | null {
  if (!dir) return null
  return join(dir, `运行日志-${new Date().toISOString().slice(0, 10)}.txt`)
}

/** 清掉 KEEP_DAYS 天前的日志 */
function prune(): void {
  const cutoff = Date.now() - KEEP_DAYS * 24 * 3600 * 1000
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const n of names) {
    if (!n.startsWith('运行日志-') || !n.endsWith('.txt')) continue
    const full = join(dir, n)
    try {
      if (statSync(full).mtimeMs < cutoff) rmSync(full, { force: true })
    } catch {
      // 删不掉就算了，下次再说
    }
  }
}
