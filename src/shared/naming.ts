/**
 * 导出文件名模板。
 *
 * 旧筛选工具有这个能力，但界面上没有入口，只能在 JSON 里手改——
 * 这次给它补上编辑界面，所以模板的渲染规则单独放这儿，界面要能实时预览。
 */

import { formatDate, todayUtc } from './values'

export interface NameContext {
  /** 匹配到的条数 */
  match: number
  /** 源文件名（不含扩展名） */
  base: string
}

export const NAME_TOKENS: { token: string; label: string }[] = [
  { token: '{date}', label: '当天日期，如 2026-09-16' },
  { token: '{time}', label: '当前时刻，如 1435' },
  { token: '{match}', label: '匹配到的条数' },
  { token: '{base}', label: '源文件名（不含扩展名）' }
]

/** 没设模板时的默认文件名 */
export function defaultFileName(base: string): string {
  return `${base}-筛选结果.xlsx`
}

function timeText(d: Date): string {
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${hh}${mm}`
}

/**
 * 把模板渲染成实际文件名。
 * 模板空着就返回空串，调用方据此退回默认文件名。
 */
export function renderFileName(template: string, ctx: NameContext): string {
  const tpl = template.trim()
  if (!tpl) return ''
  const today = todayUtc()
  let name = tpl
    .replace(/\{date\}/g, formatDate(today))
    .replace(/\{time\}/g, timeText(new Date()))
    .replace(/\{match\}/g, String(ctx.match))
    .replace(/\{base\}/g, ctx.base)

  // 用户可能只写了日期没写扩展名
  if (!/\.(xlsx|xlsm)$/i.test(name)) name += '.xlsx'
  // Windows 文件名里不能出现这几个字符，替成下划线而不是直接报错
  name = name.replace(/[\\/:*?"<>|]/g, '_')
  return name
}
