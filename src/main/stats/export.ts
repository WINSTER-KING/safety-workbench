import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'
import ExcelJS from 'exceljs'
import type { StatsDimension, StatsResult } from '../../shared/stats'

/**
 * 把统计结果写成 Excel。
 *
 * 这是一份**新表**，不是改写用户的源文件，所以样式全部自己定。
 * 样式是照用户给的样例 PPT 来的（蓝白间隔的斑马纹），
 * 这样导出的表能直接贴进汇报材料，颜色不突兀。
 */

export interface StatsExportOptions {
  targetPath: string
  result: StatsResult
  /** 统计周期，显示在标题行 */
  period: string
  /** 数据来源说明，比如"筛选结果：我负责的整改中隐患" */
  source: string
}

/**
 * 表格配色，**直接从用户给的样例 PPT 里取的**（第 2、3 页那两张统计表）。
 * 导出的 Excel 要能直接贴进汇报材料，颜色对不上会很突兀。
 */
const STYLE = {
  /** 表头填充：深蓝 */
  headerFill: 'FF4F81BD',
  /** 斑马纹的两个蓝，交替 */
  bandA: 'FFB8CCE4',
  bandB: 'FFDCE6F1',
  /** 表格内网格线用白色，和 PPT 里那套表格样式一致 */
  grid: 'FFFFFFFF',
  /** 表头文字白色 */
  headerFont: 'FFFFFFFF',
  /** 正文黑色 */
  bodyFont: 'FF000000',
  /** 标题/说明的文字色 */
  titleFont: 'FF1F4E79',
  noteFont: 'FF808080'
} as const

const border: Partial<ExcelJS.Borders> = {
  top: { style: 'thin', color: { argb: STYLE.grid } },
  left: { style: 'thin', color: { argb: STYLE.grid } },
  bottom: { style: 'thin', color: { argb: STYLE.grid } },
  right: { style: 'thin', color: { argb: STYLE.grid } }
}

function fill(argb: string): ExcelJS.Fill {
  return { type: 'pattern', pattern: 'solid', fgColor: { argb } }
}

/** 写一个维度的统计表 */
function writeDimension(
  ws: ExcelJS.Worksheet,
  title: string,
  nameTitle: string,
  dim: StatsDimension,
  note: string
): void {
  ws.columns = [{ key: 'name', width: 24 }, { key: 'count', width: 14 }]

  const t = ws.addRow([title])
  t.font = { bold: true, size: 13, color: { argb: STYLE.titleFont } }
  ws.mergeCells(t.number, 1, t.number, 2)
  t.height = 22

  const sub = ws.addRow([note])
  sub.font = { size: 10, color: { argb: STYLE.noteFont } }
  ws.mergeCells(sub.number, 1, sub.number, 2)

  ws.addRow([])

  // 表头
  const head = ws.addRow([nameTitle, '数量'])
  head.height = 24
  head.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = fill(STYLE.headerFill)
    cell.font = { bold: true, color: { argb: STYLE.headerFont }, size: 11 }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.border = border
  })

  // 数据行：蓝白交替。奇偶按数据行序算，标题那几行不参与
  dim.groups.forEach((g, i) => {
    const row = ws.addRow([g.name, g.count])
    row.height = 20
    const bg = i % 2 === 0 ? STYLE.bandA : STYLE.bandB
    row.eachCell({ includeEmpty: true }, (cell) => {
      cell.fill = fill(bg)
      cell.font = { color: { argb: STYLE.bodyFont }, size: 11 }
      cell.alignment = { horizontal: 'center', vertical: 'middle' }
      cell.border = border
    })
  })

  // 合计行：用深一档的蓝，和斑马纹区分开
  const sum = dim.groups.reduce((n, g) => n + g.count, 0)
  const total = ws.addRow(['合计', sum])
  total.height = 22
  total.eachCell({ includeEmpty: true }, (cell) => {
    cell.fill = fill(STYLE.headerFill)
    cell.font = { bold: true, color: { argb: STYLE.headerFont }, size: 11 }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.border = border
  })

  if (dim.missing > 0) {
    ws.addRow([])
    const w = ws.addRow([
      `另有 ${dim.missing} 条这一列是空的，没有计入分组` +
        (dim.fromMapping > 0 ? `（其中 ${dim.fromMapping} 条已按岗位对应关系补全）` : '')
    ])
    w.font = { size: 10, color: { argb: 'FFA35B00' } }
    ws.mergeCells(w.number, 1, w.number, 2)
  }

  // 冻结到表头下方：标题 3 行 + 表头 1 行
  ws.views = [{ state: 'frozen', ySplit: 4 }]
}

export async function exportStats(opts: StatsExportOptions): Promise<{ targetPath: string }> {
  const { result, period, source, targetPath } = opts

  const wb = new ExcelJS.Workbook()
  wb.creator = '个人安全工作台'
  wb.created = new Date()

  writeDimension(
    wb.addWorksheet('按整改部门统计'),
    '隐患整改情况统计 —— 按整改部门',
    '整改部门',
    result.byDept,
    `统计周期：${period}　数据来源：${source}　隐患总数：${result.rowCount} 条`
  )

  writeDimension(
    wb.addWorksheet('按整改人统计'),
    '隐患整改情况统计 —— 按整改责任人',
    '整改责任人',
    result.byPerson,
    `统计周期：${period}　数据来源：${source}　隐患总数：${result.rowCount} 条`
  )

  await fs.mkdir(dirname(targetPath), { recursive: true })
  await wb.xlsx.writeFile(targetPath)
  return { targetPath }
}
