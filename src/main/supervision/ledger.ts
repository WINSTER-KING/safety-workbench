import { promises as fs } from 'node:fs'
import { basename, extname } from 'node:path'
import ExcelJS from 'exceljs'
import type { CellValue } from '../../shared/data'
import {
  SUPERVISION_PENDING_STATUS,
  type SupervisionPerson,
  type SupervisionSummary
} from '../../shared/ppt'
import { displayText, formatDate, toDate } from '../../shared/values'
import { normalizeCell } from '../excel/read'

/**
 * 「监督台账」的读取与统计。
 *
 * 监督台账是监督助手系统导出的，一个工作簿 4 张表：
 *   生产问题台账 / 施工问题台账 / 无、不适用 / 监督记录统计表
 * 前两张合起来正好等于「监督记录统计表」（实测 892 + 1108 = 2000 行），
 * 所以只取汇总的那张，避免重复计数。
 *
 * 表头**占两行**（第 2 行主表头，第 3 行是「二级单位/三级单位/站点」子表头），
 * 数据从第 4 行开始。子表头行的「问题状态」是空的，按它过滤就能自动跳过。
 *
 * 口径（拿用户 12/11 那版 PPT 逐项核对过，299 / 30 / 生产 14 / 施工 16 一分不差）：
 *   待整改 = 问题状态「已提交」
 *   超期   = 待整改 且 整改期限 ≤ 当天（**含当天**）
 *   按整改人分组；没填整改人的不进图（文字总数照算）
 */

const SHEET_NAME = '监督记录统计表'
const REQUIRED_HEADERS = ['问题状态', '整改期限', '问题类型', '整改人'] as const

interface LedgerRow {
  status: string
  person: string
  problemType: string
  deadline: Date | null
}

function cellText(v: CellValue): string {
  return displayText(v).trim()
}

/**
 * 取格子的值，合并区域里非左上角的格子当作空。
 *
 * ExcelJS 会把主格（左上角）的值复制给合并区里的每一个格子——
 * 这张表的表头「问题状态」是 AO2:AO3 **纵向合并**的，不挡掉的话
 * 第 3 行（子表头行）的「问题状态」也会被读出来，多出一条假数据。
 */
function cellValue(cell: ExcelJS.Cell): unknown {
  return cell.isMerged && cell.master.address !== cell.address ? null : cell.value
}

/** 一张表里找到主表头行以及这几列的下标（1 起） */
function findHeader(ws: ExcelJS.Worksheet): { row: number; cols: Record<string, number> } | null {
  // 生产问题台账那种表 max_column 是 16383（纯格式延伸出来的），遍历前先夹一下
  const maxCol = Math.min(ws.columnCount, 200)
  const limit = Math.min(ws.rowCount, 10)
  for (let r = 1; r <= limit; r++) {
    const row = ws.getRow(r)
    const map = new Map<string, number>()
    for (let c = 1; c <= maxCol; c++) {
      const t = cellText(normalizeCell(cellValue(row.getCell(c))))
      if (t && !map.has(t)) map.set(t, c)
    }
    if (REQUIRED_HEADERS.every((h) => map.has(h))) {
      return {
        row: r,
        cols: {
          问题状态: map.get('问题状态')!,
          整改期限: map.get('整改期限')!,
          问题类型: map.get('问题类型')!,
          整改人: map.get('整改人')!
        }
      }
    }
  }
  return null
}

function pickSheet(wb: ExcelJS.Workbook): ExcelJS.Worksheet | null {
  const named = wb.worksheets.find((s) => s.name.trim() === SHEET_NAME)
  if (named) return named
  for (const ws of wb.worksheets) {
    if (findHeader(ws)) return ws
  }
  return null
}

function readRows(ws: ExcelJS.Worksheet, cols: Record<string, number>, headerRow: number): LedgerRow[] {
  const rows: LedgerRow[] = []
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r)
    const status = cellText(normalizeCell(cellValue(row.getCell(cols['问题状态']))))
    // 子表头行（二级单位/三级单位/站点）和空行的「问题状态」都是空的
    if (!status) continue
    rows.push({
      status,
      person: cellText(normalizeCell(cellValue(row.getCell(cols['整改人'])))),
      problemType: cellText(normalizeCell(cellValue(row.getCell(cols['问题类型'])))),
      deadline: toDate(normalizeCell(cellValue(row.getCell(cols['整改期限']))))
    })
  }
  return rows
}

/** 本地「今天」的日期（按项目的 UTC 日期语义：构造 UTC 午夜） */
export function todayUtc(now: Date = new Date()): Date {
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
}

function dayOf(d: Date): number {
  return Math.floor(d.getTime() / 86_400_000)
}

export function summarizeSupervision(
  rows: LedgerRow[],
  opts: { sourceFile: string; today: Date }
): SupervisionSummary {
  let pending = 0
  let overdue = 0
  let overdueProd = 0
  let overdueConstr = 0
  let blankPersonPending = 0
  let blankPersonOverdue = 0
  const groups = new Map<string, SupervisionPerson>()
  const todayDay = dayOf(opts.today)

  for (const r of rows) {
    if (r.status !== SUPERVISION_PENDING_STATUS) continue
    pending++
    const isOverdue = r.deadline !== null && dayOf(r.deadline) <= todayDay
    if (isOverdue) {
      overdue++
      if (r.problemType === '生产问题') overdueProd++
      else if (r.problemType === '施工问题') overdueConstr++
    }
    if (!r.person) {
      blankPersonPending++
      if (isOverdue) blankPersonOverdue++
      continue
    }
    const g = groups.get(r.person) ?? { name: r.person, pending: 0, overdue: 0 }
    g.pending++
    if (isOverdue) g.overdue++
    groups.set(r.person, g)
  }

  // 模板里是按姓名拼音排的，这里用同一套 zh-CN 排序，生成出来顺序一致
  const byPerson = [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))

  return {
    sourceFile: opts.sourceFile,
    totalRows: rows.length,
    pending,
    overdue,
    overdueProd,
    overdueConstr,
    blankPersonPending,
    blankPersonOverdue,
    byPerson,
    today: formatDate(opts.today)
  }
}

/** 读监督台账并算好第 1 页要的数。today 不给就按本机今天算。 */
export async function loadSupervisionSummary(
  filePath: string,
  today: Date = todayUtc()
): Promise<SupervisionSummary> {
  const ext = extname(filePath).toLowerCase()
  if (ext === '.xls') {
    throw new Error(
      '这是老格式 .xls，本工作台不支持直接读取。\n' +
        '请用 Excel 或 WPS 打开它，选「另存为」→ 文件类型选「Excel 工作簿(*.xlsx)」，\n' +
        '存成 .xlsx 后再选。'
    )
  }
  if (ext !== '.xlsx' && ext !== '.xlsm') {
    throw new Error(`不是 Excel 文件：${basename(filePath)}。监督台账请选 .xlsx。`)
  }

  try {
    await fs.access(filePath)
  } catch {
    throw new Error(`找不到监督台账文件：\n${filePath}\n\n它可能被移走或删掉了，请重新选一份。`)
  }

  const wb = new ExcelJS.Workbook()
  try {
    await wb.xlsx.readFile(filePath)
  } catch (e) {
    throw new Error(`监督台账读不出来：${(e as Error).message}`)
  }

  const ws = pickSheet(wb)
  if (!ws) {
    throw new Error(
      `「${basename(filePath)}」里没找到「${SHEET_NAME}」这张表。\n` +
        '请确认选的是监督助手导出的监督台账。'
    )
  }
  const header = findHeader(ws)
  if (!header) {
    throw new Error(
      `「${ws.name}」里找不到「${REQUIRED_HEADERS.join('、')}」这几列，\n` +
        '认不出这是不是监督台账。'
    )
  }

  const rows = readRows(ws, header.cols, header.row)
  if (rows.length === 0) {
    throw new Error(`「${ws.name}」里没有读到数据行。`)
  }
  return summarizeSupervision(rows, { sourceFile: basename(filePath), today })
}
