/**
 * 导入数据的结构。主进程解析 Excel 后按这个形状交给渲染进程。
 */

import type { Condition } from './filter'

/** 单元格值。日期统一用 Date 对象，其余保持 Excel 里的原始类型。 */
export type CellValue = string | number | boolean | Date | null

/** 一张工作表的解析结果概览 */
export interface SheetPreview {
  name: string
  /** 表头所在行，1 起。用户可以在界面上改 */
  headerRow: number
  /** 表头文本，空列名补成「列N」 */
  headers: string[]
  /** 该表原始行数（不含表头） */
  totalRows: number
  /** 真正当作数据的行数 */
  dataRows: number
  /** 跳过的完全空行 */
  blankRows: number
  /**
   * 被判为「分组行」的原始行号。
   * 这类行只有第一列有值、其余全空，是表里的分组小标题
   * （例如「重点隐患跟踪」表里的「需调度员掌握」「需跟踪进度」），不是数据。
   */
  groupRows: number[]
  /** 预览用，前若干行 */
  preview: CellValue[][]
}

export interface ImportResult {
  filePath: string
  fileName: string
  /** 'xlsx' | 'xlsm'。老格式 .xls 不支持，导入时会给出另存为的提示 */
  format: string
  /** 所有工作表表头列名的并集，设置中心的列名映射用它做候选 */
  allColumns: string[]
  sheets: SheetPreview[]
  /** 各表表头不一致时的提醒，直接展示给用户 */
  warnings: string[]
}

/** 预览行数上限。表格本身分页，这里只是导入确认页的取样。 */
export const PREVIEW_ROWS = 20

// ---------------------------------------------------------------------------
// 筛选会话：主进程与渲染进程之间的数据交换
// ---------------------------------------------------------------------------

/** 工作表在工作台里的启用状态 */
export interface SheetSelection {
  name: string
  enabled: boolean
  /** 用户可以改表头行 */
  headerRow: number
  dataRows: number
  headers: string[]
  groupRows: number[]
}

/** 主进程侧当前会话的概览 */
export interface FilterSessionState {
  /** 还没导入文件时为 null */
  imported: ImportResult | null
  sheets: SheetSelection[]
  /** 全部启用工作表加起来有多少行 */
  totalRows: number
}

/** 某一列在本轮结果里的填充情况。用来判断哪些列整列是空的。 */
export interface ColumnStat {
  name: string
  /** 有值的行数 */
  filled: number
}

/** 一次筛选跑完的结果概览 */
export interface FilterRunResult {
  /** 命中条数 */
  matchCount: number
  /** 参与筛选的总条数 */
  totalCount: number
  /** 命中数按工作表分布 */
  bySheet: { name: string; count: number }[]
  /** 各列的填充情况，界面据此决定默认显示哪些列 */
  columnStats: ColumnStat[]
}

/**
 * 表格一页的数据。
 * 值已经在主进程渲染成显示文字，渲染进程拿到就能直接铺到格子里。
 */
export interface FilterPage {
  total: number
  /** 每行是「列名 → 显示文字」 */
  rows: Record<string, string>[]
  /** 与 rows 一一对应的原始 Excel 行号 */
  excelRows: number[]
}

export interface FilterQuery {
  conditions: Condition[]
  combinator: 'and' | 'or'
}

