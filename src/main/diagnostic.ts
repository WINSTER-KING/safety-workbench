import { app } from 'electron'
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import { release } from 'node:os'
import { getCachedConfig, getConfigPath } from './store'
import { getMainWindow } from './window'
import { getLogDir, todayLogPath } from './log'
import { inspectSourceFile } from './data/sourceFile'
import { resolveTemplate, sidecarPath } from './ppt/generate'
import { COLUMN_ROLES } from '../shared/types'

/**
 * 诊断报告。
 *
 * 用户电脑上出问题的时候，靠来回问"你那儿是什么情况"太慢——把运行环境、
 * 关键文件的状态、配置摘要和最近的日志一次性打包成一个文件，发过来就能看。
 *
 * **不含业务数据**：只有部门名、计数和路径，没有隐患内容和人员名单。
 * 报告开头也写清楚了这一点，用户敢发。
 */

export interface DiagnosticResult {
  /** 报告所在的文件夹 */
  dir: string
  /** 生成的文件（报告 + 截图） */
  files: string[]
  /** 日志本身没法带上（太长）时说明一下 */
  note?: string
}

/** 报告里最多带多少行日志——够看出崩溃前发生了什么，又不至于几百 K */
const LOG_TAIL_LINES = 300

function fileState(p: string | null | undefined, label: string): string {
  if (!p) return `${label}：未设置`
  try {
    const st = statSync(p)
    const when = new Date(st.mtimeMs).toLocaleString('zh-CN')
    return `${label}：${p}\n    存在，${st.size} 字节，修改于 ${when}`
  } catch {
    return `${label}：${p}\n    ✗ 找不到这个文件`
  }
}

/** 读当天日志的最后若干行 */
async function logTail(): Promise<string[]> {
  const p = todayLogPath()
  if (!p || !existsSync(p)) return []
  try {
    const text = await fs.readFile(p, 'utf-8')
    const lines = text.split('\n').filter((l) => l.trim())
    return lines.slice(-LOG_TAIL_LINES)
  } catch (e) {
    return [`（日志读不出来：${(e as Error).message}）`]
  }
}

export async function generateDiagnostic(): Promise<DiagnosticResult> {
  const now = new Date()
  const cfg = getCachedConfig()
  const cfgPath = getConfigPath()

  const dir = join(app.getPath('userData'), '诊断报告')
  mkdirSync(dir, { recursive: true })

  const stamp = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}-${String(now.getHours()).padStart(2, '0')}${String(
    now.getMinutes()
  ).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
  const files: string[] = []

  // ---- 界面截图：界面类问题（错位、显示不全）光靠文字说不清 ----------------
  const win = getMainWindow()
  if (win && !win.isDestroyed()) {
    try {
      const image = await win.webContents.capturePage()
      const shot = join(dir, `主窗口-${stamp}.png`)
      await fs.writeFile(shot, image.toPNG())
      files.push(shot)
    } catch (e) {
      console.log(`[诊断] 截图失败：${(e as Error).message}`)
    }
  }

  // ---- 关键文件状态 --------------------------------------------------------
  const src = await inspectSourceFile()
  const scheme = cfg.scope.schemes.find((s) => s.id === cfg.scope.activeId)
  const tpl = resolveTemplate(cfg.lastPptTemplate)
  const exe = sidecarPath()
  const tplPath = cfg.lastPptTemplate ? tpl.path : null

  const unmapped = COLUMN_ROLES.filter((r) => !cfg.columnMapping[r.key]?.trim()).map(
    (r) => r.label
  )

  const lines: string[] = [
    '个人安全工作台 · 诊断报告',
    '='.repeat(60),
    `生成时间：${now.toLocaleString('zh-CN')}`,
    `程序版本：${app.getVersion()}`,
    '',
    '这份报告只包含运行环境、文件路径和计数，**不含隐患内容和人员名单**。',
    '反馈问题时把整个「诊断报告」文件夹发过来即可。',
    '',
    '【运行环境】',
    `  系统：Windows ${release()}`,
    `  架构：${process.arch}`,
    `  Electron：${process.versions.electron}`,
    `  Chrome：${process.versions.chrome}`,
    `  Node：${process.versions.node}`,
    `  是否打包：${app.isPackaged ? '是' : '否（开发环境）'}`,
    `  程序目录：${app.getAppPath()}`,
    `  数据目录：${app.getPath('userData')}`,
    '',
    '【配置文件】',
    fileState(cfgPath, '  config.json'),
    `  配置版本：${cfg.configVersion}`,
    '',
    '【模块一 导出的文件（统计和提醒的数据来源）】',
    src.path
      ? `  ${src.path}\n    ${src.exists ? `存在，${src.rows} 行` : '✗ 找不到这个文件'}` +
        (src.error ? `\n    ${src.error}` : '')
      : '  未导出过（还没在「隐患筛选」里点过导出）',
    '',
    '【模块三 用到的文件】',
    fileState(cfg.lastPptKeyFile, '  重点隐患跟踪表'),
    tplPath
      ? fileState(tplPath, '  PPT 模板（自选）')
      : `  PPT 模板：用内置的\n    ${tpl.path}`,
    fileState(exe, '  PPT 生成程序'),
    '',
    '【配置摘要】',
    `  范围方案：${cfg.scope.schemes.length} 套　当前启用：${scheme?.name ?? '无'}`,
    scheme
      ? `    我负责的整改部门 ${scheme.rectifyDepts.length} 个：${scheme.rectifyDepts.join('、') || '（空）'}`
      : '    （没有启用任何方案）',
    `    我负责的责任部门 ${scheme?.responsibleDepts.length ?? 0} 个`,
    `  岗位对应关系：${cfg.postAssignments.length} 条`,
    `  部门显示名：${cfg.deptDisplayNames.length} 条` +
      (cfg.deptDisplayNames.length
        ? `（${cfg.deptDisplayNames.map((a) => `${a.from}→${a.to}`).join('、')}）`
        : ''),
    `  筛选预设：${cfg.filterRules.length} 条　另存为：${cfg.savedFilters.length} 条`,
    `  提醒规则：${cfg.reminderRules.length} 条　总开关：${
      cfg.reminderSettings.enabled ? '开' : '关'
    }　暂停中：${cfg.reminderSettings.paused ? '是' : '否'}`,
    `  免打扰：${
      cfg.reminderSettings.dndEnabled
        ? `${cfg.reminderSettings.dndStart} ~ ${cfg.reminderSettings.dndEnd}`
        : '未开启'
    }`,
    `  列名映射没填的：${unmapped.length ? unmapped.join('、') : '无'}`,
    `  关闭窗口时：${cfg.behavior.closeAction === 'quit' ? '直接退出' : '收进托盘'}`,
    '',
    '【日志】',
    `  目录：${getLogDir() || '（未初始化）'}`,
    ''
  ]

  const tail = await logTail()
  if (tail.length) {
    lines.push(`  最近 ${tail.length} 行：`, '  ' + '-'.repeat(56))
    lines.push(...tail.map((l) => `  ${l}`))
    lines.push('  ' + '-'.repeat(56))
  } else {
    lines.push('  （今天还没有日志）')
  }

  const txt = join(dir, `诊断报告-${stamp}.txt`)
  await fs.writeFile(txt, lines.join('\n'), 'utf-8')
  // 报告放最前面，用户一眼看到该发哪个
  files.unshift(txt)

  // 日志文件本身也复制一份过去——报告里只有末尾 300 行，
  // 但排查"昨天还好好的"这类问题时需要完整的
  const logFile = todayLogPath()
  if (logFile && existsSync(logFile)) {
    const copy = join(dir, `运行日志-${stamp}.txt`)
    try {
      await fs.copyFile(logFile, copy)
      files.push(copy)
    } catch {
      // 复制不了就算了，报告里的摘要够用
    }
  }

  console.log(`[诊断] 已生成 ${files.length} 个文件，输出目录：${dir}`)
  return { dir, files }
}
