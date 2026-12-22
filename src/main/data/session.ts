import type { FilterSessionState, ImportResult, SheetSelection } from '../../shared/data'
import { readWorkbook, toImportResult, type LoadedSheet, type LoadedWorkbook } from '../excel/read'

/**
 * 「当前导入的那份 Excel」。
 *
 * 隐患筛选和提醒中心共用这一份：用户在模块一里导入了数据，
 * 提醒中心直接就能用，不用再传一次。
 */

interface DataSession {
  workbook: LoadedWorkbook | null
  /** 启用的工作表名 */
  enabled: Set<string>
  /** 用户手工指定的表头行 */
  headerOverrides: Record<string, number>
}

const session: DataSession = {
  workbook: null,
  enabled: new Set(),
  headerOverrides: {}
}

/** 数据变了要通知谁。提醒中心靠它重建提醒项。 */
type Listener = () => void
const listeners = new Set<Listener>()

export function onDataChanged(cb: Listener): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

function notify(): void {
  for (const cb of listeners) {
    try {
      cb()
    } catch (e) {
      console.error('[数据] 变更通知回调出错:', (e as Error).message)
    }
  }
}

export function getWorkbook(): LoadedWorkbook | null {
  return session.workbook
}

export function hasData(): boolean {
  return session.workbook !== null
}

/** 当前启用的工作表 */
export function enabledSheets(): LoadedSheet[] {
  const wb = session.workbook
  if (!wb) return []
  return wb.sheets.filter((s) => session.enabled.has(s.name))
}

export function buildState(): FilterSessionState {
  const wb = session.workbook
  if (!wb) return { imported: null, sheets: [], totalRows: 0 }

  const imported: ImportResult = toImportResult(wb)
  const sheets: SheetSelection[] = wb.sheets.map((s) => ({
    name: s.name,
    enabled: session.enabled.has(s.name),
    headerRow: s.headerRow,
    dataRows: s.rows.length,
    headers: s.headers,
    groupRows: s.groupRows
  }))
  const totalRows = sheets.filter((s) => s.enabled).reduce((n, s) => n + s.dataRows, 0)
  return { imported, sheets, totalRows }
}

export async function importFile(filePath: string): Promise<FilterSessionState> {
  const wb = await readWorkbook(filePath)
  session.workbook = wb
  session.headerOverrides = {}
  // 默认全部工作表都启用（按用户要求"直接读取所有工作表"）
  session.enabled = new Set(wb.sheets.map((s) => s.name))
  const state = buildState()
  notify()
  return state
}

export function setSheetEnabled(name: string, enabled: boolean): FilterSessionState {
  if (enabled) session.enabled.add(name)
  else session.enabled.delete(name)
  const state = buildState()
  notify()
  return state
}

/** 重新按当前的表头覆盖重新解析一次文件 */
async function reparse(): Promise<void> {
  const wb = session.workbook
  if (!wb) return
  session.workbook = await readWorkbook(wb.filePath, session.headerOverrides)
}

export async function setHeaderRow(name: string, row: number): Promise<FilterSessionState> {
  session.headerOverrides[name] = row
  await reparse()
  const state = buildState()
  notify()
  return state
}

export function reset(): void {
  session.workbook = null
  session.enabled.clear()
  session.headerOverrides = {}
  notify()
}
