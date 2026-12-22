import { app, BrowserWindow, Menu } from 'electron'
import { promises as fsp } from 'node:fs'
import { createHash } from 'node:crypto'
import { IPC } from '../shared/types'
import { registerIpc } from './ipc'
import { createMainWindow } from './window'
import { getConfigPath, getCachedConfig, getConfigRevision, loadConfig } from './store'
import * as filter from './filter/session'
import {
  fireSummaryNow,
  rebuild,
  setEvents,
  setPaused,
  start,
  stop,
  testFire,
  watchData
} from './reminder/engine'
import { showDue, showSummary } from './reminder/popup'
import { createTray, destroyTray, setTrayGroup } from './tray'
import { setQuitting } from './window'
import { autoLoadOnStartup, checkForNewer } from './data/autoImport'
import { initLog, installCrashHandlers } from './log'
import { generate } from './ppt/generate'

/**
 * 开发期自检开关：设了 WB_SCREENSHOT=<png 路径> 时，
 * 等界面真正画出来再截图存盘，然后退出。
 * 可选 WB_SCREENSHOT_CLICK=<CSS 选择器> 会在截图前先点一下该元素，
 * 方便截到设置中心这类非首屏页面。
 * 正常使用不会设这些变量，所以不影响交付的程序。
 */
async function captureAndQuit(outPath: string): Promise<void> {
  const which = process.env['WB_SCREENSHOT_WINDOW'] ?? 'main'
  try {
    // 测弹窗时要多等一会儿——弹窗是延后弹出的，得等它出来。
    // 而且窗口列表要在等完之后重新取，因为弹窗是后开的。
    const wait = process.env['WB_AUTO_TEST_REMINDER'] ? 3500 : 1200
    await new Promise((r) => setTimeout(r, wait))

    const wins = BrowserWindow.getAllWindows()
    // 不能靠"取最后一个"来认弹窗：getAllWindows 的顺序并不保证按创建时间，
    // 实测弹窗反而排在主窗口前面。按 URL 里的 hash 认才可靠。
    const win =
      which === 'popup'
        ? wins.find((w) => w.webContents.getURL().includes('#popup'))
        : wins.find((w) => !w.webContents.getURL().includes('#popup'))
    if (!win) {
      console.error(`[截图] 没找到要截的窗口（${which}）：共 ${wins.length} 个`)
      return
    }

    const click = process.env['WB_SCREENSHOT_CLICK']
    if (click) {
      // 用 | 分隔的多步操作，按顺序执行。两种写法：
      //   <css选择器>   点这个元素
      //   js:<表达式>   直接求值，用来改下拉框的值这类点击做不到的事
      for (const step of click.split('|').map((s) => s.trim()).filter(Boolean)) {
        const code = step.startsWith('js:')
          ? step.slice(3)
          : `document.querySelector(${JSON.stringify(step)})?.click()`
        await win.webContents.executeJavaScript(code)
        await new Promise((r) => setTimeout(r, 600))
      }
    }

    const image = await win.webContents.capturePage()
    await fsp.writeFile(outPath, image.toPNG())
    console.log(`[截图] 已写入 ${outPath}（窗口 ${wins.indexOf(win) + 1}/${wins.length}）`)
  } catch (e) {
    // 截图失败也必须退出，否则这个进程会一直占着单实例锁，
    // 后面每次启动都判定"已有实例在跑"，静默什么都不做
    console.error('[截图] 失败:', (e as Error).message)
  } finally {
    // 用 exit 而不是 quit：quit 会走完整的关闭流程（触发 beforeunload 等），
    // 自动化场景下偶尔会挂住不退，把单实例锁一直占着。截图进程不需要那些收尾。
    app.exit(0)
  }
}

// 只允许一个实例：重复双击图标时把已有窗口调到前面，而不是开出第二个程序
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  /**
   * 【不要加 in-process-gpu —— 已经踩过，2026-09-18 撤掉】
   *
   * 它能把 GPU 进程并进主进程、省 83 MB（391 → 308 MB），在这台开发机上
   * 界面毫无异常。但用户办公电脑（Windows 10 + 老显卡驱动）装上之后
   * **反复闪退**：弹窗是「透明 + 置顶」窗口，最吃 GPU，驱动一出问题，
   * 以前只是 GPU 进程崩、Chromium 自己重启、程序照活；
   * 合并之后 GPU 跑在主进程里，一崩就是整个程序没了。
   *
   * 教训：省内存的开关如果会改变崩溃的**影响范围**，就不能只看开发机。
   * 开发机是 Windows 11 + 新显卡，驱动的问题在那儿根本暴露不出来。
   */
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.focus()
  })

  void app.whenReady().then(async () => {
    // 无边框窗口不需要系统菜单；留着它只会让 Alt 弹出个空菜单栏
    Menu.setApplicationMenu(null)

    // 日志落盘要放在最前面：后面所有 console 输出都跟着进文件，
    // 「诊断报告」靠它还原"出事之前发生了什么"
    initLog()
    installCrashHandlers()
    console.log('='.repeat(50))

    // 启动时把「读了哪个文件、文件里到底有什么、解析后剩多少」全打出来。
    // 排查"配置改了没生效"时，这三行能一次说清是路径问题、文件问题还是解析问题。
    const cfgPath = getConfigPath()
    console.log(`[启动] 时刻：${new Date().toLocaleString('zh-CN')}`)
    console.log(`[启动] 应用名：${app.getName()}　userData：${app.getPath('userData')}`)
    console.log(`[启动] 配置文件：${cfgPath}`)

    let rawInfo: string
    try {
      const buf = await fsp.readFile(cfgPath)
      const text = buf.toString('utf-8')
      const hash = createHash('sha256').update(buf).digest('hex').slice(0, 16)
      const j = JSON.parse(text) as {
        postAssignments?: unknown
        scope?: { schemes?: Array<{ name?: string; rectifyDepts?: unknown[] }> }
      }
      const pa = Array.isArray(j.postAssignments) ? j.postAssignments.length : String(j.postAssignments)
      const schemes = Array.isArray(j.scope?.schemes) ? j.scope.schemes : []
      const scText = schemes
        .map((s) => `${s.name}(整改部门${Array.isArray(s.rectifyDepts) ? s.rectifyDepts.length : '?'}个)`)
        .join('、')
      rawInfo =
        `${buf.length} 字节 / ${text.length} 字符 / 指纹 ${hash}　` +
        `原文 schemes=${schemes.length}[${scText}]、postAssignments=${pa}`
    } catch (e) {
      rawInfo = `读取失败：${(e as Error).message}`
    }
    console.log(`[启动] 原始文件：${rawInfo}`)

    const cfg = await loadConfig()
    console.log(
      `[启动] 解析后：范围方案 ${cfg.scope.schemes.length} 套` +
        `（${cfg.scope.schemes.map((s) => s.name).join('、') || '无'}）、` +
        `岗位对应关系 ${cfg.postAssignments.length} 条、` +
        `预设规则 ${cfg.filterRules.length} 条`
    )

    // 自动载入导出文件夹里最新的一份隐患清单。
    // 放在开窗之前，界面一起来就有数据，不用等。
    const auto = await autoLoadOnStartup()
    if (auto.loaded) {
      console.log(`[启动] ${auto.reason}`)
    } else if (cfg.autoImport.enabled) {
      console.log(`[启动] 未自动载入：${auto.reason}`)
    }

    // 开发期自检：设了 WB_AUTO_IMPORT=<xlsx 路径> 就在开窗前先把文件导进来。
    // 文件选择走的是系统原生对话框，自动化点不了，只能这样把界面推到有数据的状态。
    const autoImport = process.env['WB_AUTO_IMPORT']
    if (autoImport) {
      try {
        await filter.importFile(autoImport)
        console.log(`[自动导入] ${autoImport}`)
      } catch (e) {
        console.error('[自动导入] 失败:', (e as Error).message)
      }
    }

    registerIpc()
    const win = createMainWindow()

    // 托盘是工作台级的：先建好，各模块再往菜单里挂自己的项
    const trayOk = createTray(() => {
      setQuitting(true)
      app.quit()
    })
    if (!trayOk) {
      console.warn('[托盘] 不可用，关窗口将直接退出程序')
    }

    // 把调度器接上弹窗：到点了就开右下角的小窗
    setEvents({
      onDue: (reminders, fanout) => showDue(reminders, fanout),
      onSummary: (summary) => showSummary(summary),
      onPetRefresh: () => undefined
    })
    watchData()
    await rebuild()
    start()

    // 提醒中心往托盘菜单里加自己的两项。
    // 菜单里的「暂停提醒」是个勾选项，状态跟着配置走。
    const refreshTrayMenu = (): void => {
      const cfg = getCachedConfig()
      setTrayGroup('reminder', [
        { id: 'summary', label: '今日提醒汇总', click: () => void fireSummaryNow() },
        {
          id: 'pause',
          label: '暂停提醒',
          type: 'checkbox',
          checked: cfg.reminderSettings.paused,
          click: () => {
            void (async () => {
              await setPaused(!getCachedConfig().reminderSettings.paused)
              refreshTrayMenu()
            })()
          }
        }
      ])
    }
    refreshTrayMenu()
    // 配置里改了暂停/开关，托盘菜单上的勾选状态要跟上
    app.on('browser-window-focus', refreshTrayMenu)

    app.on('before-quit', () => setQuitting(true))
    app.on('will-quit', () => {
      stop()
      destroyTray()
    })

    // 窗口每次重新获得焦点时看一眼配置文件有没有被外部改过。
    // 脚本改了配置、或者程序开了很久，界面都能自己跟上，不用重启。
    win.on('focus', () => {
      void (async () => {
        const before = getConfigRevision()
        const next = await loadConfig()
        if (getConfigRevision() !== before && !win.isDestroyed()) {
          console.log('[配置] 检测到磁盘上的配置有变化，已推给界面刷新')
          win.webContents.send(IPC.configChanged, next)
        }

        // 顺便看看导出文件夹里有没有新一版隐患清单
        const newer = await checkForNewer()
        if (newer.loaded && !win.isDestroyed()) {
          console.log(`[自动载入] ${newer.reason}`)
          win.webContents.send(IPC.dataChanged, newer.reason ?? '已载入新数据')
        }
      })()
    })

    const shot = process.env['WB_SCREENSHOT']
    if (shot) {
      win.once('ready-to-show', () => void captureAndQuit(shot))
    }

    // 开发期自检：设了就立刻弹一条测试提醒，用来截弹窗的样子
    if (process.env['WB_AUTO_TEST_REMINDER']) {
      setTimeout(() => testFire(), 1500)
    }

    /**
     * 开发期自检：跑一次真实的 PPT 生成，把结果打出来就退出。
     *
     * 格式：WB_TEST_PPT=<重点隐患跟踪表>|<模板路径或留空>|<输出路径>
     *
     * 专门为**打包后**准备的：子进程路径、resources 里的模板，这类东西
     * 在开发环境全对、一打包就断，而且断了只报一句"找不到程序"。
     * 每次打完包拿它跑一遍，比等用户来报错强。
     */
    const testPpt = process.env['WB_TEST_PPT']
    if (testPpt) {
      setTimeout(() => {
        void (async () => {
          const [key, tpl, out] = testPpt.split('|')
          let code = 1
          try {
            const r = await generate(key, tpl || null, out)
            console.log(`[PPT自检] ok=${r.ok}${r.errorCode ? ` code=${r.errorCode}` : ''}`)
            if (r.error) console.log(`[PPT自检] error=${r.error}`)
            for (const p of r.pages ?? []) {
              console.log(
                `[PPT自检] 第${p.slide}页 ok=${p.ok} 表格${p.tableRows ?? '-'}行 图表${p.chartPoints ?? '-'}点`
              )
            }
            code = r.ok ? 0 : 1
          } catch (e) {
            console.error(`[PPT自检] 抛异常：${(e as Error).message}`)
          }
          app.exit(code)
        })()
      }, 1200)
    }

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createMainWindow()
    })
  })

  app.on('window-all-closed', () => {
    app.quit()
  })
}
