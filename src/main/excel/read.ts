import { basename, extname } from 'node:path'
import ExcelJS from 'exceljs'
import type { CellValue, ImportResult, SheetPreview } from '../../shared/data'
import { PREVIEW_ROWS } from '../../shared/data'
import { isBlank } from '../../shared/values'

/** 一行数据 + 它在 Excel 里的原始行号（导出删行时要用原始行号，不能用序号） */
export interface LoadedRow {
  excelRow: number
  cells: CellValue[]
}

export interface LoadedSheet {
  name: string
  headerRow: number
  headers: string[]
  rows: LoadedRow[]
  /** 完全空、被丢弃的行数 */
  blankRows: number
  /** 被判为分组小标题的行号 */
  groupRows: number[]
}

export interface LoadedWorkbook {
  filePath: string
  fileName: string
  format: 'xlsx' | 'xlsm'
  sheets: LoadedSheet[]
  warnings: string[]
}

// ---------------------------------------------------------------------------
// 单元格值规整
// ---------------------------------------------------------------------------

/** ExcelJS 的单元格值可能是公式、富文本、超链接等对象，统一压成朴素值 */
export function normalizeCell(raw: unknown): CellValue {
  if (raw === null || raw === undefined) return null
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw
  if (typeof raw === 'string' || typeof raw === 'number' || typeof raw === 'boolean') return raw
  if (typeof raw === 'object') {
    const o = raw as Record<string, unknown>
    // 公式单元格取缓存结果
    if ('result' in o) return normalizeCell(o.result)
    // 富文本，把各段拼起来
    if (Array.isArray(o.richText)) {
      return o.richText.map((t) => String((t as { text?: unknown }).text ?? '')).join('')
    }
    if ('text' in o) return String(o.text)
    if ('error' in o) return String(o.error)
  }
  return String(raw)
}

// ---------------------------------------------------------------------------
// 表头识别
// ---------------------------------------------------------------------------

/** 猜表头行的扫描范围。真实表里标题/说明一般不会超过前几行。 */
const HEADER_SCAN_ROWS = 10

/**
 * 猜表头行（返回 1 起的行号）。
 *
 * 两个坑都要绕开：
 *  - 第一行常常是合并单元格的大标题（「2026年重点隐患跟踪统计表」），不是表头；
 *  - 也不能取「非空格子最多」的那行——数据行里多冒出一个备注格就会盖过真表头
 *    （实测有张表真表头 5 格、首行数据却有 6 格，多出来的是个手滑填错位置的备注）。
 *
 * 所以判据改成：**第一个非空格子数达到整列数一半（至少 2 个）的行**。
 */function detectHeaderRow(rows: CellValue[][], columnCount: number): number {
  const threshold = Math.max(2, Math.ceil(columnCount / 2))
  const limit = Math.min(rows.length, HEADER_SCAN_ROWS)

  for (let i = 0; i < limit; i++) {
    if (rows[i].filter((c) => !isBlank(c)).length >= threshold) return i + 1
  }

  // 一行都不达标（例如只有一列的表），退回非空最多的那一行
  let bestRow = 1
  let bestCount = -1
  for (let i = 0; i < limit; i++) {
    const count = rows[i].filter((c) => !isBlank(c)).length
    if (count > bestCount) {
      bestCount = count
      bestRow = i + 1
    }
  }
  return bestRow
}

/** 表头文本。空格补成「列N」，重名追加 #2 #3，保证每列能唯一引用 */
function buildHeaders(row: CellValue[], columnCount: number): string[] {
  const seen = new Map<string, number>()
  const headers: string[] = []
  for (let c = 0; c < columnCount; c++) {
    const raw = row[c]
    let name = isBlank(raw) ? '' : String(raw instanceof Date ? raw.toISOString() : raw).trim()
    if (!name) name = `列${c + 1}`
    const n = seen.get(name)
    if (n === undefined) {
      seen.set(name, 1)
    } else {
      seen.set(name, n + 1)
      name = `${name}#${n + 1}`
    }
    headers.push(name)
  }
  return headers
}

/** 一行里只有第一列有值、其余全空 —— 视为分组小标题，不是数据 */
function isGroupRow(row: CellValue[]): boolean {
  if (isBlank(row[0])) return false
  for (let c = 1; c < row.length; c++) {
    if (!isBlank(row[c])) return false
  }
  return true
}

function rowIsBlank(row: CellValue[]): boolean {
  return row.every((c) => isBlank(c))
}

// ---------------------------------------------------------------------------
// 各格式的读取
// ---------------------------------------------------------------------------

async function readXlsx(filePath: string): Promise<{ name: string; rows: CellValue[][] }[]> {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)
  const out: { name: string; rows: CellValue[][] }[] = []
  wb.eachSheet((ws) => {
    const columnCount = Math.max(ws.columnCount, 1)
    const rows: CellValue[][] = []
    const last = ws.rowCount
    for (let r = 1; r <= last; r++) {
      const row = ws.getRow(r)
      const cells: CellValue[] = []
      for (let c = 1; c <= columnCount; c++) {
        const cell = row.getCell(c)
        // 合并区域里非左上角的格子，ExcelJS 会把主格的值复制一份过来。
        // 不挡掉的话，一个跨列的标题会凭空填满整行，把表头识别带偏。
        const raw = cell.isMerged && cell.master.address !== cell.address ? null : cell.value
        cells.push(normalizeCell(raw))
      }
      rows.push(cells)
    }
    out.push({ name: ws.name, rows })
  })
  return out
}

// ---------------------------------------------------------------------------
// 对外入口
// ---------------------------------------------------------------------------

/** 老式 .xls 的扩展名。识别出来是为了给一句能照着做的提示，不是要支持它。 */
const LEGACY_XLS = '.xls'

export async function readWorkbook(
  filePath: string,
  /** 用户手工指定的表头行：工作表名 → 行号。没给的按自动识别。 */
  headerOverrides?: Record<string, number>
): Promise<LoadedWorkbook> {
  const ext = extname(filePath).toLowerCase()

  if (ext === LEGACY_XLS) {
    // 刻意不支持 .xls：读它要引一个带已知漏洞的第三方库，而把老表另存一次
    // 只要三秒钟。所以这里把话说明白，让用户知道该怎么办。
    throw new Error(
      '这是老格式 .xls，本工作台不支持直接读取。\n' +
        '请用 Excel 或 WPS 打开它，选「另存为」→ 文件类型选「Excel 工作簿(*.xlsx)」，\n' +
        '存成 .xlsx 后再导入即可。'
    )
  }
  if (ext !== '.xlsx' && ext !== '.xlsm') {
    throw new Error(`不支持的文件类型：${ext || '（无扩展名）'}。请选择 .xlsx 或 .xlsm 文件。`)
  }

  const rawSheets = await readXlsx(filePath)
  const format: 'xlsx' | 'xlsm' = ext === '.xlsm' ? 'xlsm' : 'xlsx'
  const warnings: string[] = []

  const sheets: LoadedSheet[] = []
  for (const raw of rawSheets) {
    const columnCount = Math.max(raw.rows.reduce((m, r) => Math.max(m, r.length), 0), 1)
    if (raw.rows.length === 0 || raw.rows.every(rowIsBlank)) {
      continue // 空表直接丢掉，不占用界面
    }

    const auto = detectHeaderRow(raw.rows, columnCount)
    // 用户指了就用他的，但夹在合法范围内，免得越界读到 undefined
    const wanted = headerOverrides?.[raw.name]
    const headerRow =
      wanted && wanted >= 1 && wanted <= raw.rows.length ? Math.floor(wanted) : auto
    const headers = buildHeaders(raw.rows[headerRow - 1] ?? [], columnCount)

    const rows: LoadedRow[] = []
    const groupRows: number[] = []
    let blankRows = 0
    for (let i = headerRow; i < raw.rows.length; i++) {
      const cells = raw.rows[i]
      const excelRow = i + 1
      if (rowIsBlank(cells)) {
        blankRows++
        continue
      }
      if (isGroupRow(cells)) {
        groupRows.push(excelRow)
        continue
      }
      rows.push({ excelRow, cells })
    }

    if (rows.length === 0) continue
    sheets.push({ name: raw.name, headerRow, headers, rows, blankRows, groupRows })
  }

  if (sheets.length === 0) {
    throw new Error('这个文件里没有找到可用的数据表（可能都是空的，或者只有表头没有数据行）。')
  }

  // 各表列名不一致时提前说一声：按列名筛选时，缺这一列的表里的行会被判为不命中
  const headerSets = sheets.map((s) => new Set(s.headers))
  if (sheets.length > 1 && headerSets.some((h) => h.size !== headerSets[0].size)) {
    warnings.push(
      `这个文件里有 ${sheets.length} 张工作表，且它们的表头不完全一致。按列筛选时，某些表可能缺这一列。`
    )
  }

  return {
    filePath,
    fileName: basename(filePath),
    format,
    sheets,
    warnings
  }
}

/** 把解析结果压成给界面看的概览 */
export function toImportResult(lb: LoadedWorkbook): ImportResult {
  const sheetPreviews: SheetPreview[] = lb.sheets.map((s) => ({
    name: s.name,
    headerRow: s.headerRow,
    headers: s.headers,
    totalRows: s.rows.length + s.blankRows + s.groupRows.length,
    dataRows: s.rows.length,
    blankRows: s.blankRows,
    groupRows: s.groupRows,
    preview: s.rows.slice(0, PREVIEW_ROWS).map((r) => r.cells)
  }))

  // 列名并集，保持首次出现的顺序
  const allColumns: string[] = []
  const seen = new Set<string>()
  for (const s of lb.sheets) {
    for (const h of s.headers) {
      if (!seen.has(h)) {
        seen.add(h)
        allColumns.push(h)
      }
    }
  }

  return {
    filePath: lb.filePath,
    fileName: lb.fileName,
    format: lb.format,
    allColumns,
    sheets: sheetPreviews,
    warnings: lb.warnings
  }
}
