import { BrowserWindow, shell } from 'electron'
import { join } from 'node:path'
import { IPC, type AppConfig, type WindowState } from '../shared/types'
import { getCachedConfig } from './store'
import { isTrayAvailable } from './tray'

let mainWindow: BrowserWindow | null = null

/**
 * 真正要退出程序时置为 true。
 * 不加这个开关的话，用户在托盘点「退出」会被"收进托盘"的逻辑挡回来——
 * 变成永远退不出去，只能去任务管理器杀进程。
 */
let quitting = false

export function setQuitting(v: boolean): void {
  quitting = v
}

function trayAvailable(): boolean {
  return isTrayAvailable()
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow
}

/**
 * 把最新的配置推给界面，让它刷新。
 *
 * 主进程自己改了配置（比如模块一导出后记下 `lastFilterExport`）时调它——
 * 界面里存的那份就旧了，不推的话会出现"明明导过了，模块二还说没有"。
 * 界面上有没落盘的改动时它自己会忽略这次推送，不会把用户敲的东西冲掉。
 */
export function pushConfig(config: AppConfig): void {
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  win.webContents.send(IPC.configChanged, config)
}

export function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 1024,
    minHeight: 660,
    show: false,
    // 无系统边框：标题栏由渲染进程自绘
    frame: false,
    // 无边框窗口在 Windows 上要靠 thickFrame 才能保留投影、缩放边和贴边分屏
    thickFrame: true,
    // Windows 11 默认会给所有窗口加圆角，那是系统 DWM 画的、不是我们画的。
    // 这套界面里全是直角，圆角边框和它对不上，所以显式关掉。
    // （Windows 11 22000 以前的版本本来就没有圆角，这个选项不影响。）
    roundedCorners: false,
    backgroundColor: '#f5f5f7',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  mainWindow = win

  // 先隐藏、内容就绪再显示，避免白屏闪一下
  win.once('ready-to-show', () => win.show())

  const pushState = (): void => {
    if (win.isDestroyed()) return
    win.webContents.send(IPC.windowStateChanged, readWindowState(win))
  }
  win.on('maximize', pushState)
  win.on('unmaximize', pushState)
  win.on('enter-full-screen', pushState)
  win.on('leave-full-screen', pushState)

  // 把渲染进程的 console 和加载失败转发到主进程的终端。
  // 不加这个的话，界面一旦报错就只是一片空白，终端里一个字都看不到，
  // 排查时等于瞎猜。
  win.webContents.on('console-message', (...args: unknown[]) => {
    const detail = args[1]
    if (detail && typeof detail === 'object' && 'message' in detail) {
      const d = detail as { level?: string; message?: string; sourceId?: string; lineNumber?: number }
      console.log(`[界面/${d.level ?? 'log'}] ${d.message}   ${d.sourceId ?? ''}:${d.lineNumber ?? ''}`)
    } else {
      // 旧版签名：(event, level, message, line, sourceId)
      console.log(`[界面] ${String(args[2])}   ${String(args[4])}:${String(args[3])}`)
    }
  })

  win.webContents.on('did-fail-load', (_e, code, desc, url) => {
    console.error(`[界面] 加载失败 (${code} ${desc})：${url}`)
  })

  win.webContents.on('render-process-gone', (_e, details) => {
    console.error(`[界面] 渲染进程崩溃：${details.reason}`)
  })

  // F12 开关开发者工具（打包后同样可用，方便同事报障时抓信息）
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') {
      win.webContents.toggleDevTools()
    }
  })

  // 程序内不允许打开外部网页——所有外链交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url)
    return { action: 'deny' }
  })

  // 关窗口时的行为由配置决定：收进托盘（提醒要在后台继续跑）还是真退出。
  // 配置在设置中心里改，即时生效。
  win.on('close', (e) => {
    if (quitting) return
    const cfg = getCachedConfig()
    if (cfg.behavior.closeAction === 'tray' && trayAvailable()) {
      e.preventDefault()
      win.hide()
      console.log('[窗口] 已收进托盘（提醒仍在后台运行）')
    }
  })

  win.on('closed', () => {
    mainWindow = null
  })

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(devUrl)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

export function readWindowState(win: BrowserWindow): WindowState {
  return {
    maximized: win.isMaximized(),
    fullscreen: win.isFullScreen()
  }
}

export function minimizeWindow(): void {
  mainWindow?.minimize()
}

export function toggleMaximizeWindow(): void {
  const win = mainWindow
  if (!win) return
  if (win.isMaximized()) {
    win.unmaximize()
  } else {
    win.maximize()
  }
}

export function closeWindow(): void {
  mainWindow?.close()
}
