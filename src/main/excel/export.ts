import { promises as fs } from 'node:fs'
import { basename, dirname, resolve } from 'node:path'
import ExcelJS from 'exceljs'

/**
 * 保格式导出。
 *
 * 做法是**重开原始工作簿、删掉不保留的行、再另存**——不是重新拼一个表。
 * 这样原表的列宽、字体、填充、边框、合并单元格、数字格式全都原样留着，
 * 用户在 Excel 里看到的样子和导出后一致。
 *
 * 注意一个已知边界：ExcelJS 的读写往返不保证保留图表、图片、透视表这类
 * 复杂对象。数据台账一般没有这些东西，真遇到会丢，导出前界面会提示。
 */

export interface ExportSheetPlan {
  name: string
  /** 表头所在行，1 起。它以上的行（大标题等）一律保留 */
  headerRow: number
  /** 要保留的数据行的原始 Excel 行号 */
  keepRows: number[]
}

export interface ExportResult {
  targetPath: string
  keptRows: number
  /** 因为没勾选而从导出文件里去掉的工作表 */
  removedSheets: string[]
}

export async function exportSelected(opts: {
  sourcePath: string
  sheets: ExportSheetPlan[]
  targetPath: string
}): Promise<ExportResult> {
  const { sourcePath, sheets, targetPath } = opts

  // source 和 target 是同一个文件的话，ExcelJS 边读边写会把自己的输入毁掉
  if (resolve(sourcePath).toLowerCase() === resolve(targetPath).toLowerCase()) {
    throw new Error('不能覆盖正在读取的源文件，请换一个文件名或目录。')
  }

  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(sourcePath)

  const planByName = new Map(sheets.map((s) => [s.name, s]))
  const removedSheets: string[] = []

  // 先删掉没被选中的工作表。要先把 worksheet 快照出来再删，
  // 否则会在遍历过程中改动集合。
  for (const ws of [...wb.worksheets]) {
    if (!planByName.has(ws.name)) {
      removedSheets.push(ws.name)
      wb.removeWorksheet(ws.id)
    }
  }

  if (wb.worksheets.length === 0) {
    throw new Error('没有勾选任何工作表，导不出内容。')
  }

  let keptRows = 0

  for (const ws of wb.worksheets) {
    const plan = planByName.get(ws.name)
    if (!plan) continue

    const keep = new Set(plan.keepRows)
    keptRows += keep.size

    // 快照一次总行数：spliceRows 会改动 rowCount，循环条件里读它会漏删
    const lastRow = ws.rowCount

    // 从下往上逐行删。
    //
    // 为什么不用批量删（spliceRows 的 count > 1）：实测 ExcelJS 4.4.0 在
    // count > 1 时**静默什么都不做**，不报错也不删行。踩过一次，
    // 表现是导出的文件行数完全不对。
    //
    // 之所以从下往上：删掉第 r 行只会把 r 之后的行上移，r 之前的行号不受影响，
    // 所以倒着遍历时还没处理的行号一直有效。正着删会越删越错位。
    for (let r = lastRow; r > plan.headerRow; r--) {
      if (keep.has(r)) continue
      ws.spliceRows(r, 1)
    }
  }

  await fs.mkdir(dirname(targetPath), { recursive: true })
  await wb.xlsx.writeFile(targetPath)

  return { targetPath: resolve(targetPath), keptRows, removedSheets }
}

/** 另存对话框的默认文件名（不含目录）*/
export function suggestName(sourcePath: string): string {
  return `${basename(sourcePath).replace(/\.(xlsx|xlsm)$/i, '')}-筛选结果.xlsx`
}
