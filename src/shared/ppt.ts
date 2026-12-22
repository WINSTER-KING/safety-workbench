/**
 * 重点隐患 PPT（模块三）的数据结构。
 *
 * 主进程把这些打包成一个「作业文件」交给 Python 子进程，
 * 子进程只负责**按模板设定好的位置**把内容放进去。
 */

export interface PptTableSpec {
  /** 表头。给 null 表示沿用模板原有的表头 */
  headers: string[] | null
  rows: (string | number)[][]
  /** 表头/正文的字号。不给就用模板里原有的 */
  headerFontSize?: number
  bodyFontSize?: number
  /** 模板里那个表格形状的名字，不给就取第一个表格 */
  shapeName?: string
}

export interface PptChartSeriesSpec {
  /** 系列名。不给就用模板里原有的 */
  name: string
  /** 每个类目一个值；null = 这一格留空（不是 0） */
  values: (number | null)[]
}

export interface PptChartSpec {
  categories: string[]
  /** 单系列写法（老的三页版式用） */
  values?: number[]
  seriesName?: string
  /** 多系列写法（新版第 1 页的两根柱子） */
  series?: PptChartSeriesSpec[]
}

/**
 * 把文本框里的「数字 run」按顺序换成新值。
 *
 * 第 1 页那段文字里的 7 个数字在模板里是各自独立的 run（带红字），
 * 整段重写会把颜色冲掉，所以只改数字本身。
 */
export interface PptNumbersSpec {
  /** 文本框的形状名（从模板里认出来，不写死） */
  shapeName: string
  /** 按文本框里数字出现的顺序给值 */
  values: (string | number)[]
}

export interface PptPage {
  /** 第几页，从 0 开始 */
  slideIndex: number
  /** 要改的标题文本；不给就保持模板原样 */
  title?: string
  /** 标题所在的文本框名字 */
  titleShape?: string
  table?: PptTableSpec
  chart?: PptChartSpec
  numbers?: PptNumbersSpec
}

export interface PptJob {
  templatePath: string
  outputPath: string
  pages: PptPage[]
}

export interface PptPageReport {
  slide: number
  ok: boolean
  reason?: string
  title?: string
  tableRows?: number
  chartPoints?: number
  /** 替换掉的数字个数（新版第 1 页那段文字） */
  numbers?: number
  table?: string
  chart?: string
}

export interface PptResult {
  ok: boolean
  output?: string
  error?: string
  /**
   * 出错的类型，界面据此给不同的处置建议。
   *   'sidecar-missing' —— pptgen.exe 不在（开发环境没打包）
   *   'output-locked'   —— 目标 pptx 写不进去，通常正被 PowerPoint 打开着
   */
  errorCode?: 'sidecar-missing' | 'output-locked'
  pages?: PptPageReport[]
}

/**
 * 模板里三页的默认标题。模板是用户给的，标题文字来自样例，
 * 界面上允许改。
 */
export const DEFAULT_PPT_TITLES = {
  page1: '二、气矿跟进重点隐患（闭环系统）',
  page2: '三、闭环系统隐患整改情况',
  page3: '三、闭环系统隐患整改情况'
}

// ---------------------------------------------------------------------------
// 界面用：准备结果
// ---------------------------------------------------------------------------

/** 第 1 页的一行 + 它的关联状态，预览表要按行标出来 */
export interface PptPreviewRow {
  /** 六列内容，顺序和 headers 一致 */
  cells: string[]
  /** 整改期限有没有从模块一那份数据里关联上 */
  deadlineMatched: boolean
}

/** 一个分组，只用于回顾览用的简表 */
export interface PptGroup {
  name: string
  count: number
}

/**
 * 「确认结果」和「预览内容」两步要显示的东西。
 *
 * 关联不上的条数、范围外剔掉的部门都要**如实报出来**——
 * 只报"成功填了 N 条"的话，用户根本不知道少了什么，
 * 这正是之前踩过的静默偏差。
 */
export interface PptPrepareSummary {
  headers: string[]
  rows: PptPreviewRow[]
  /** 因为「整改部门」不在我负责的范围而被剔掉的，按部门名归拢 */
  excludedDepts: PptGroup[]
  /** 整改期限关联上的条数 */
  filledDeadline: number
  /** 关联不上的条数（PPT 里这些格填「/」） */
  missingDeadline: number
  /** 第 2 页：按整改责任人 */
  page2: PptGroup[]
  /** 第 3 页：按整改部门 */
  page3: PptGroup[]
  /** 统计口径的数据来源文件名 */
  sourceFile: string
  /** 重点隐患跟踪那份文件的名字 */
  keyFile: string
}

/** 整改期限取不到时，PPT 里填这个（用户定的：暂时没定就用它占位） */
export const EMPTY_DEADLINE_TEXT = '/'

/** 预览表里那一列「匹配状态」的标题 */
export const MATCH_STATUS_HEADER = '整改期限匹配'

// ---------------------------------------------------------------------------
// 新版汇报材料第 1 页：HSE 监督助手（数据来自「监督台账」）
// ---------------------------------------------------------------------------

/**
 * 统计口径是拿用户 12/11 那版 PPT 反推并逐项核对过的：
 *  - 待整改 = 问题状态「已提交」
 *  - 超期   = 待整改 且 整改期限 ≤ 当天（含当天）
 *  - 按整改人分图，没填整改人的不进图（但文字总数含它们）
 * 这两个数和 PPT 上的 299 / 30（生产 14、施工 16）一分不差。
 */
export const SUPERVISION_PENDING_STATUS = '已提交'

/** 新版汇报 PPT 第 1 页的标题关键词，用来在模板里认出这一页 */
export const SUPERVISION_SLIDE_KEYWORD = '监督助手'

/** 按整改人分组的一行 */
export interface SupervisionPerson {
  name: string
  /** 待整改条数 */
  pending: number
  /** 其中超期的条数 */
  overdue: number
}

export interface SupervisionSummary {
  /** 台账文件名 */
  sourceFile: string
  /** 「监督记录统计表」里的总条数 */
  totalRows: number
  /** 待整改 = 问题状态「已提交」 */
  pending: number
  /** 超期 = 待整改 且 整改期限 ≤ 今天（含当天） */
  overdue: number
  overdueProd: number
  overdueConstr: number
  /** 待整改里没填整改人的条数（不进图，文字总数照算） */
  blankPersonPending: number
  /** 待整改且没填整改人的里，超期的条数 */
  blankPersonOverdue: number
  /** 按整改人分组，按姓名拼音排序；只含有待整改的人 */
  byPerson: SupervisionPerson[]
  /** 算「超期」用的今天，yyyy-MM-dd */
  today: string
}

/** 周报：一次生成 4 页的入参（第 1 页监督助手 + 第 2–4 页重点隐患） */
export interface WeeklyGeneratePayload {
  /** 监督台账（第 1 页） */
  ledgerPath: string
  /** 重点隐患跟踪表（第 2 页） */
  keyFilePath: string
  /** null = 内置新版四页底稿 */
  templatePath: string | null
  outputPath: string
  /** 界面手填的「今年累计检查问题隐患」（项）——台账里只有一部分，这个数要照系统填 */
  manualTotal: string
  /** 可选：改第 2–4 页的标题；不给就保持模板原样 */
  titles?: Partial<Record<'page1' | 'page2' | 'page3', string>>
}

/**
 * 第 1 页文字里的三个数。
 *
 * **只有「今年累计检查问题隐患」要手填**——台账只有一部分数据，算不出来。
 * 「未整改」就是台账里算出来的待整改数（问题状态「已提交」）；
 * 「已整改」和「整改率」都由 总数 − 待整改 推出来，不用另填。
 * （12/11 那份对得上：4836 − 299 = 4537，94%。）
 */
export interface SupervisionTotals {
  /** 今年累计检查问题隐患（项） */
  total: string
  /** 已整改 = 总数 − 待整改 */
  rectified: string
  /** 累计整改率：四舍五入取整，带 % */
  rate: string
}

/**
 * 由手填的总数 + 台账里算出的待整改数，推出「已整改 / 整改率」。
 * 返回 null 表示总数不合格（不是数字，或者比待整改数还少）。
 */
export function computeSupervisionTotals(
  manualTotal: string,
  pending: number
): SupervisionTotals | null {
  const total = manualTotal.trim().replace(/[,，\s]/g, '')
  if (!/^\d+$/.test(total)) return null
  const n = Number(total)
  if (n < pending) return null
  const rectified = n - pending
  const rate = n > 0 ? Math.round((rectified / n) * 100) : 0
  return { total: String(n), rectified: String(rectified), rate: `${rate}%` }
}

