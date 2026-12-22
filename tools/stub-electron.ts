/**
 * electron 的桩，只给自检脚本用。
 *
 * 主进程的代码里到处在 `app.getPath('userData')`，
 * 自检脚本跑在纯 Node 里没有 electron，所以用 esbuild 的 --alias 把它换掉。
 * 数据目录走环境变量 WB_TEST_DIR，默认放临时目录。
 */
import { mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const base = process.env.WB_TEST_DIR ?? join(tmpdir(), 'wb-selftest')
mkdirSync(base, { recursive: true })

export const app = {
  getPath: (_name: string): string => base,
  getName: (): string => 'safety-workbench',
  getAppPath: (): string => process.cwd(),
  isPackaged: false
}

export const ipcMain = { handle: (): void => undefined }
export const shell = { showItemInFolder: (): void => undefined }
export const dialog = {}
export const Menu = { setApplicationMenu: (): void => undefined }
export const BrowserWindow = class {}
export const Tray = class {}
export const nativeImage = { createFromPath: () => ({}) }
export default { app, ipcMain, shell, dialog, Menu, BrowserWindow, Tray, nativeImage }
