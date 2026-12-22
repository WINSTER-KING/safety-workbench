/**
 * 单元格值的规整、显示与比较。
 *
 * 全部筛选比较都走这里，保证「表格里看到的」和「筛选时比对的」是同一套规则——
 * 旧工具曾因为显示和匹配各写一套而出现对不上的情况。
 *
 * 【日期一律按 UTC 语义处理】
 * Excel 里的日期没有时区。ExcelJS 读出来的是「UTC 午夜」，本机在 GMT+8 看就是早上 8 点。
 * 如果这里改用本地 getter，纯日期碰上带时分的值就会整体推移一天，
 * 而且换一台时区设置不同的电脑结果还会变。所以：读、构造、比较全部走 UTC，
 * 结果与运行机器的时区无关。
 */

import type { CellValue } from './data'

export function isBlank(v: CellValue): boolean {
  if (v === null || v === undefined) return true
  if (typeof v === 'string') return v.trim() === ''
  return false
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

/** 统一的日期格式：yyyy-MM-dd，带时分就补上 HH:mm */
export function formatDate(d: Date): string {
  const date = `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
  if (d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0) return date
  return `${date} ${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
}

/** 给用户看的文字。表格、预览、导出提示都用它。 */
export function displayText(v: CellValue): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return formatDate(v)
  if (typeof v === 'boolean') return v ? '是' : '否'
  // String(1.0) 本身就是 "1"，Excel 里存成浮点的序号不会显示成 1.0
  return String(v)
}

/**
 * 用于文本比较的值：两端去空白。
 * 序号 1 和 1.0 在这里会归一到同一个字符串，所以「序号」能当关联键用。
 */
export function comparableText(v: CellValue): string {
  if (v === null || v === undefined) return ''
  if (v instanceof Date) return formatDate(v)
  if (typeof v === 'boolean') return v ? '是' : '否'
  return typeof v === 'number' ? String(v) : v.trim()
}

/**
 * 转成数字。转不了返回 null（调用方据此判定「该行不算命中」）。
 * 会去掉千分位逗号和全角空格。
 */
export function toNumber(v: CellValue): number | null {
  if (v === null || v === undefined) return null
  if (typeof v === 'number') return Number.isFinite(v) ? v : null
  if (typeof v === 'boolean') return v ? 1 : 0
  // 日期不是数字。对它做数值比较没有意义，判为不命中。
  if (v instanceof Date) return null
  const s = v.replace(/[\s,　]/g, '')
  if (!/^[-+]?\d*\.?\d+(?:[eE][-+]?\d+)?$/.test(s)) return null
  const n = Number(s)
  return Number.isFinite(n) ? n : null
}

/** 1900 日期系统的序列号起点。serial 1 = 1900-01-01。 */
const EXCEL_EPOCH_MS = Date.UTC(1899, 11, 30)

/**
 * 数字当 Excel 日期序列号解释。
 *
 * 阈值 20000（约 1954 年）是刻意留的安全边距：序号、数量这类小整数
 * 不会被误当成日期，而我们真正会当日期用的值都远大于它。
 */
const SERIAL_MIN = 20000
const SERIAL_MAX = 109600 // 约 2200 年

function fromSerial(n: number): Date | null {
  if (n < SERIAL_MIN || n > SERIAL_MAX) return null
  const ms = EXCEL_EPOCH_MS + Math.round(n * 86400000)
  const d = new Date(ms)
  return Number.isNaN(d.getTime()) ? null : d
}

/**
 * 转成日期。转不了返回 null。
 *
 * 只认这几种写法：真正的日期对象、Excel 序列号、以及常见的年月日文本。
 * 旧工具那套「数字 .1 读作 1 月」的约定是为另一份台账定的，这里不照搬；
 * 等拿到隐患数据的真实日期写法样例后再按需补。
 */
export function toDate(v: CellValue): Date | null {
  if (v === null || v === undefined) return null
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v
  if (typeof v === 'number') return fromSerial(v)
  if (typeof v === 'boolean') return null

  const s = v.trim()
  if (!s) return null

  // 2026-09-14 / 2026/9/14 / 2026.9.14，可带时分秒
  const m = s.match(
    /^(\d{4})[-/.年](\d{1,2})(?:[-/.月](\d{1,2}))?[日号]?(?:[ T]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/
  )
  if (m) {
    const [, y, mo, d, h, mi, sec] = m
    const year = Number(y)
    const month = Number(mo)
    const day = d ? Number(d) : 1
    if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31) return null
    const hh = h ? Number(h) : 0
    const mm = mi ? Number(mi) : 0
    const ss = sec ? Number(sec) : 0
    if (hh > 23 || mm > 59 || ss > 59) return null
    const dt = new Date(Date.UTC(year, month - 1, day, hh, mm, ss))
    // 反查一遍，挡掉 2 月 30 日这种会被 Date 自动进位的非法日期
    if (
      dt.getUTCFullYear() !== year ||
      dt.getUTCMonth() !== month - 1 ||
      dt.getUTCDate() !== day
    ) {
      return null
    }
    return dt
  }

  // 纯时分 9:05，没有日期，这里不处理（缺日期无法定位）
  return null
}

/** 日期只保留「天」的部分，给范围比较用 */
export function startOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0))
}

export function endOfDay(d: Date): Date {
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999))
}

/**
 * 「今天」的 UTC 表示。
 * 按本机看到的年月日取值，再造成 UTC 日期，这样才能和数据里的 UTC 日期直接比。
 */
export function todayUtc(): Date {
  const now = new Date()
  return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
}

const DAY_MS = 86400000

// ---------------------------------------------------------------------------
// 相对日期
// ---------------------------------------------------------------------------

/**
 * 相对日期的写法。以 @ 开头，和普通日期文字区分开。
 *
 * 「本周到期隐患」这类规则必须用相对日期——写成固定的某一天，
 * 第二天打开程序规则就过期了。
 */
export const DATE_TOKENS: { token: string; label: string }[] = [
  { token: '@today', label: '今天' },
  { token: '@tomorrow', label: '明天' },
  { token: '@nextMonday', label: '下周一' },
  { token: '@thisWeekSunday', label: '本周日' },
  { token: '@thisMonthEnd', label: '本月最后一天' },
  { token: '@today+7', label: '今天起 7 天后' },
  { token: '@today+30', label: '今天起 30 天后' },
  { token: '@today-7', label: '今天前 7 天' }
]

/** 今天 = 周几。0 = 周一 …… 6 = 周日（不用 Date 默认的周日=0） */
function weekIndexMondayFirst(d: Date): number {
  return (d.getUTCDay() + 6) % 7
}

/**
 * 把日期文字解析成具体日期。
 * 普通写法（2026-09-21）走 toDate；@ 开头的相对写法按 today 现算。
 */
export function resolveDateToken(
  text: string | undefined,
  today: Date = todayUtc()
): Date | null {
  if (!text) return null
  const t = text.trim()
  if (!t) return null
  if (!t.startsWith('@')) return toDate(t)

  const rel = t.match(/^@today([+-])(\d+)$/)
  if (rel) {
    const n = Number(rel[2]) * (rel[1] === '+' ? 1 : -1)
    return new Date(today.getTime() + n * DAY_MS)
  }

  switch (t) {
    case '@today':
      return today
    case '@tomorrow':
      return new Date(today.getTime() + DAY_MS)
    case '@nextMonday': {
      // 今天就是周一的话，"下周一"指下一周的周一，所以固定加 7 天
      const wd = weekIndexMondayFirst(today)
      return new Date(today.getTime() + (wd === 0 ? 7 : 7 - wd) * DAY_MS)
    }
    case '@thisWeekSunday':
      return new Date(today.getTime() + (6 - weekIndexMondayFirst(today)) * DAY_MS)
    case '@thisMonthEnd':
      // 下个月的第 0 天 = 本月最后一天
      return new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0))
    default:
      return null
  }
}

/** 给界面显示用：把 @ 写法翻译成中文说明，普通日期原样返回 */
export function describeDateToken(text: string | undefined): string {
  if (!text) return ''
  const t = text.trim()
  if (!t.startsWith('@')) return t
  const known = DATE_TOKENS.find((x) => x.token === t)
  return known ? known.label : t
}

/**
 * 比较两个显示文本，用于表格排序。
 * 两边都是数字就按数值比（否则 10 会排在 9 前面），
 * 其余按中文本地顺序，并开启 numeric 让「第2条」排在「第10条」前。
 * 空值一律排最后。
 */
export function compareDisplay(a: string, b: string): number {
  const ae = a.trim() === ''
  const be = b.trim() === ''
  if (ae && be) return 0
  if (ae) return 1
  if (be) return -1

  const an = Number(a)
  const bn = Number(b)
  if (!Number.isNaN(an) && !Number.isNaN(bn)) return an - bn

  return a.localeCompare(b, 'zh-CN', { numeric: true })
}
