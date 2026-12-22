import { Menu, Tray, app, nativeImage } from 'electron'
import { join } from 'node:path'
import { getMainWindow, createMainWindow } from './window'

/**
 * 系统托盘。
 *
 * 托盘和「关窗口收进后台」是**工作台级**的能力，不属于任何单个模块：
 * 将来隐患筛选想常驻也能直接用。所以这里提供一个注册接口，
 * 各模块把自己的菜单项挂进来，托盘只负责把它们拼起来。
 */

interface TrayItem {
  id: string
  label: string
  type?: 'normal' | 'separator' | 'checkbox'
  checked?: boolean
  enabled?: boolean
  click?: () => void
}

/** 各模块挂上来的菜单项，按注册顺序拼在基础菜单之后 */
const groups = new Map<string, TrayItem[]>()

let tray: Tray | null = null

function iconPath(): string {
  // 打包后 extraResources 会把 resources/ 放到进程资源目录下
  return app.isPackaged
    ? join(process.resourcesPath, 'tray.png')
    : join(app.getAppPath(), 'resources', 'tray.png')
}

function buildMenu(onQuit: () => void): Menu {
  const template: Electron.MenuItemConstructorOptions[] = [
    {
      label: '打开主窗口',
      click: () => showMainWindow()
    }
  ]

  for (const items of groups.values()) {
    if (items.length === 0) continue
    template.push({ type: 'separator' })
    for (const it of items) {
      if (it.type === 'separator') {
        template.push({ type: 'separator' })
        continue
      }
      template.push({
        label: it.label,
        type: it.type === 'checkbox' ? 'checkbox' : 'normal',
        checked: it.checked,
        enabled: it.enabled !== false,
        click: it.click
      })
    }
  }

  template.push({ type: 'separator' }, { label: '退出程序', click: onQuit })
  return Menu.buildFromTemplate(template)
}

let quitHandler: (() => void) | null = null

export function createTray(onQuit: () => void): boolean {
  if (tray) return true
  quitHandler = onQuit
  let image = nativeImage.createFromPath(iconPath())
  if (image.isEmpty()) {
    // 图标读不到时纯色兜底，至少别让托盘整个不可用——
    // 没有托盘图标，用户就只能去任务管理器杀进程
    image = nativeImage.createEmpty()
  }
  try {
    tray = new Tray(image)
  } catch (e) {
    console.error('[托盘] 创建失败:', (e as Error).message)
    tray = null
    return false
  }
  tray.setToolTip('个人安全工作台')
  tray.setContextMenu(buildMenu(onQuit))
  // 双击托盘图标直接开主窗口（Windows 上托盘图标的习惯操作）
  tray.on('double-click', () => showMainWindow())
  return true
}

export function isTrayAvailable(): boolean {
  return tray !== null
}

/** 某个模块注册/更新自己的菜单项。传空数组就是撤销。 */
export function setTrayGroup(group: string, items: TrayItem[]): void {
  if (items.length === 0) groups.delete(group)
  else groups.set(group, items)
  if (tray && quitHandler) tray.setContextMenu(buildMenu(quitHandler))
}

export function showMainWindow(): void {
  let win = getMainWindow()
  if (!win || win.isDestroyed()) {
    win = createMainWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  if (!win.isVisible()) win.show()
  win.focus()
}

export function destroyTray(): void {
  tray?.destroy()
  tray = null
}
