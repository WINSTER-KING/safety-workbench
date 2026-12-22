import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import type { DueReminder, SummaryPayload } from '../../shared/reminder'

/**
 * 提醒弹窗。
 *
 * 每个弹窗是一个独立的无边框窗口，贴在屏幕右下角，**不抢焦点**
 * （不能打断正在打字的人），多个弹窗自下而上堆叠。
 *
 * 关掉弹窗就是关掉窗口。因为 skipTaskbar + 无边框，用户不太会"找不到"它们，
 * 但还是限制同时最多开几个，免得一次涌进来几十个铺满屏幕。
 */

const POPUP_W = 380
const POPUP_H_SINGLE = 172
const POPUP_H_BATCH = 300
const POPUP_H_SUMMARY = 300
/** 同时最多开几个弹窗，多出来的折叠成一条汇总 */
const MAX_POPUPS = 4
const GAP = 10
const MARGIN = 16

type PopupKind = 'single' | 'batch' | 'summary'

interface PopupPayload {
  kind: PopupKind
  reminders?: DueReminder[]
  summary?: SummaryPayload
}

/** id → 弹窗内容。渲染进程按 id 来取自己要显示什么。 */
const payloads = new Map<string, PopupPayload>()
/** 当前开着的弹窗。Map 保持插入顺序，就是自下而上的堆叠顺序。 */
const open = new Map<string, BrowserWindow>()
let seq = 0

function nextId(): string {
  seq += 1
  return `p${Date.now().toString(36)}${seq}`
}

export function getPopupPayload(id: string): PopupPayload | null {
  return payloads.get(id) ?? null
}

function workArea(): Electron.Rectangle {
  // 用主屏的工作区（不含任务栏），弹窗才不会被任务栏挡住
  return screen.getPrimaryDisplay().workArea
}

function layout(): void {
  const area = workArea()
  const x = area.x + area.width - POPUP_W - MARGIN
  // 自下而上堆叠
  let bottom = area.y + area.height - MARGIN
  for (const win of open.values()) {
    if (win.isDestroyed()) continue
    const height = win.getBounds().height || POPUP_H_SINGLE
    win.setBounds({ x, y: bottom - height, width: POPUP_W, height })
    bottom -= height + GAP
  }
}

function createPopup(id: string, height: number, kind: PopupKind): BrowserWindow {
  const area = workArea()
  const win = new BrowserWindow({
    width: POPUP_W,
    height,
    x: area.x + area.width - POPUP_W - MARGIN,
    y: area.y + area.height - height - MARGIN,
    frame: false,
    resizable: false,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // 不进任务栏、不抢焦点：提醒不该打断用户手头的事
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    show: false,
    backgroundColor: '#00000000',
    transparent: true,
    hasShadow: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.setAlwaysOnTop(true, 'screen-saver')

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (devUrl) {
    void win.loadURL(`${devUrl}#popup?id=${id}&kind=${kind}`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'), {
      hash: `popup?id=${id}&kind=${kind}`
    })
  }

  win.once('ready-to-show', () => {
    win.showInactive() // 显示但不激活，不抢焦点
    layout()
  })

  win.on('closed', () => {
    payloads.delete(id)
    open.delete(id)
    layout()
  })

  open.set(id, win)
  return win
}

/** 关掉某个弹窗（渲染进程点「知道了」「完成」时调用） */
export function closePopup(id: string): void {
  const win = open.get(id)
  if (win && !win.isDestroyed()) win.close()
}

export function closeAllPopups(): void {
  for (const win of [...open.values()]) {
    if (!win.isDestroyed()) win.close()
  }
}

export function openPopupCount(): number {
  let n = 0
  for (const win of open.values()) if (!win.isDestroyed()) n++
  return n
}

// ---------------------------------------------------------------------------
// 对外入口
// ---------------------------------------------------------------------------

/**
 * 到点了，弹窗。
 * fanout 为 true（一次到点很多条）时折叠成一条汇总，不然会铺满屏幕。
 */
export function showDue(reminders: DueReminder[], fanout: boolean): void {
  if (reminders.length === 0) return

  const already = openPopupCount()
  // 已经开着好几个了，就别再开新的——把这次的也并进一条汇总
  if (fanout || already + reminders.length > MAX_POPUPS) {
    const id = nextId()
    payloads.set(id, { kind: 'batch', reminders })
    createPopup(id, POPUP_H_BATCH, 'batch')
    return
  }

  for (const r of reminders) {
    const id = nextId()
    payloads.set(id, { kind: 'single', reminders: [r] })
    createPopup(id, POPUP_H_SINGLE, 'single')
  }
}

export function showSummary(summary: SummaryPayload): void {
  const id = nextId()
  payloads.set(id, { kind: 'summary', summary })
  createPopup(id, POPUP_H_SUMMARY, 'summary')
}
