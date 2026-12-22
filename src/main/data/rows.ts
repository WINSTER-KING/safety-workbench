import type { CellValue } from '../../shared/data'
import type { LoadedSheet } from '../excel/read'

/**
 * 行级访问。
 *
 * 隐患筛选和提醒中心都要按「行」处理同一份数据，
 * 所以这部分从筛选引擎里抽出来单独放，两个模块共用。
 */

/** 一行在筛选/提醒时的视图 */
export interface RowRef {
  sheetName: string
  /** 原始 Excel 行号，导出删行要用它 */
  excelRow: number
  cells: CellValue[]
  /** 该行所属工作表的「列名 → 列下标」 */
  colIndex: Map<string, number>
}

/** 把一张表的表头建成 列名 → 下标 的索引 */
export function buildColumnIndex(sheet: LoadedSheet): Map<string, number> {
  const m = new Map<string, number>()
  sheet.headers.forEach((h, i) => {
    // 重名列已经带了 #2 后缀，不会互相覆盖
    if (!m.has(h)) m.set(h, i)
  })
  return m
}

export function collectRows(sheets: LoadedSheet[]): RowRef[] {
  const out: RowRef[] = []
  for (const sheet of sheets) {
    const colIndex = buildColumnIndex(sheet)
    for (const r of sheet.rows) {
      out.push({ sheetName: sheet.name, excelRow: r.excelRow, cells: r.cells, colIndex })
    }
  }
  return out
}

/** 取某行在某列上的值；该表没有这一列时返回 undefined */
export function cellAt(row: RowRef, header: string): CellValue | undefined {
  const i = row.colIndex.get(header)
  if (i === undefined) return undefined
  return row.cells[i] ?? null
}

/** 这张表有没有这一列 */
export function hasColumn(sheets: LoadedSheet[], header: string): boolean {
  return sheets.some((s) => s.headers.includes(header))
}
