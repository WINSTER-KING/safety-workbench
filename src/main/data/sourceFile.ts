import { promises as fs } from 'node:fs'
import { basename } from 'node:path'
import { getCachedConfig } from '../store'
import { readWorkbook } from '../excel/read'
import { collectRows, type RowRef } from './rows'

/**
 * 所有模块的**统一基础数据来源**：「隐患筛选」导出的文件。
 *
 * 两个来源，都是模块一导出的：
 *   - 「我负责的整改中隐患」——用户的核心预设（我的部门 + 未关闭：工单待执行 / 已转隐患），
 *     提醒和 PPT 用它
 *   - 「我负责的隐患台账」——我的部门 + **全部状态**（含已关闭），
 *     闭环漏斗和按期整改率用它。没有"已完成"的记录，那些指标就算不出来
 *
 * 为什么统一走文件：
 *   - 用户在模块一导出了什么，下游就算什么、就提醒什么，口径一致
 *   - 数据来源是看得见的一份文件，出问题能直接打开核对
 *   - 重启程序后照样能用（路径记在配置里）
 *
 * 之前统计和提醒各自读"内存里导入的数据"，那是**自动载入的原始台账**，
 * 和用户筛出来的不是一回事——用户以为在看筛选结果，其实拿到的是整张表。
 * 这类静默的偏差比报错危险得多，所以统一到这里，只认文件。
 */

export interface SourceFileInfo {
  /** 配置里记的路径 */
  path: string | null
  fileName: string
  exists: boolean
  /** 文件里的数据行（解析后缓存） */
  rows: RowRef[]
  /** 读不了时的原因，界面上直接显示 */
  error?: string
}

/**
 * 解析结果按「路径 + 修改时间」缓存，避免每次 tick 都重读 Excel。
 *
 * 用 Map 而不是单个槽：现在有两个来源（明细 + 台账），单槽会互相顶掉，
 * 每读一次就重新解析一遍。上限很小——正常也就这两份文件。
 */
const cache = new Map<string, RowRef[]>()
const CACHE_LIMIT = 4

function cacheKey(path: string, mtime: number): string {
  // 用 JSON 数组而不是拼字符串：路径里可能有各种字符，拼接会撞车
  return JSON.stringify([path, mtime])
}

function remember(key: string, rows: RowRef[]): void {
  cache.set(key, rows)
  if (cache.size > CACHE_LIMIT) {
    // 简单地丢最早那个（Map 保持插入顺序）
    const oldest = cache.keys().next().value
    if (oldest !== undefined) cache.delete(oldest)
  }
}

export function clearSourceCache(): void {
  cache.clear()
}

/**
 * 按配置里的路径读一份导出文件。
 *
 * missing / unreadable 两段话分开传：不同来源的补救办法不一样
 * （明细没了去模块一重导，台账没了也一样，但话得说到点子上）。
 */
async function loadAt(
  path: string | null,
  notSet: string,
  missing: (p: string) => string,
  unreadable: (e: unknown) => string
): Promise<SourceFileInfo> {
  if (!path) {
    return { path: null, fileName: '', exists: false, rows: [], error: notSet }
  }

  const fileName = basename(path)
  let mtime = 0
  try {
    mtime = (await fs.stat(path)).mtimeMs
  } catch {
    return { path, fileName, exists: false, rows: [], error: missing(path) }
  }

  const key = cacheKey(path, mtime)
  const hit = cache.get(key)
  if (hit) return { path, fileName, exists: true, rows: hit }

  try {
    const wb = await readWorkbook(path)
    const rows = collectRows(wb.sheets)
    remember(key, rows)
    return { path, fileName, exists: true, rows }
  } catch (e) {
    return { path, fileName, exists: false, rows: [], error: unreadable(e) }
  }
}

/** 读「我负责的整改中隐患」（模块一当前预设导出的那份，只含未关闭） */
export async function loadSourceRows(): Promise<SourceFileInfo> {
  return loadAt(
    getCachedConfig().lastFilterExport?.path ?? null,
    '还没有「隐患筛选」导出的文件。请先去「隐患筛选」跑一次筛选，点「选择位置并导出」，再回到这里。',
    (p) =>
      `找不到「隐患筛选」导出的文件：\n${p}\n\n` +
      '请先去「隐患筛选」重新导出一份，或者在上面「换一个文件」指定新位置。',
    (e) => `读不了这个文件：${(e as Error).message}\n\n请先去「隐患筛选」重新导出一份。`
  )
}

/**
 * 读「我负责的隐患台账」（我的部门 + 全部状态）。
 *
 * 闭环漏斗和按期整改率靠它——那份「只含未关闭」的明细里
 * 没有已关闭的记录，算不出任何跟"完成"有关的指标。
 */
export async function loadLedgerRows(): Promise<SourceFileInfo> {
  return loadAt(
    getCachedConfig().lastScopeLedger?.path ?? null,
    '还没有「我负责的隐患台账」。去「隐患筛选」重新导出一次就会一并生成——\n' +
      '闭环漏斗和按期整改率要用它，那份「待执行」的明细里没有已关闭的记录。',
    (p) =>
      `找不到「我负责的隐患台账」：\n${p}\n\n` +
      '请先去「隐患筛选」重新导出一份（导出时会一并生成台账）。',
    (e) => `读不了台账文件：${(e as Error).message}\n\n请先去「隐患筛选」重新导出一份。`
  )
}

/** 只想知道"在不在、多少行"，不用拿全部数据 */
export interface SourceInfoBrief {
  path: string | null
  fileName: string
  exists: boolean
  rows: number
  exportedAt: string | null
  ruleName: string
  error?: string
}

function brief(info: SourceFileInfo, cfg: { at: string; ruleName: string } | null): SourceInfoBrief {
  return {
    path: info.path,
    fileName: info.fileName,
    exists: info.exists,
    rows: info.rows.length,
    exportedAt: cfg?.at ?? null,
    ruleName: cfg?.ruleName ?? '',
    error: info.error
  }
}

export async function inspectSourceFile(): Promise<SourceInfoBrief> {
  const cfg = getCachedConfig()
  return brief(await loadSourceRows(), cfg.lastFilterExport)
}

export async function inspectLedgerFile(): Promise<SourceInfoBrief> {
  const cfg = getCachedConfig()
  return brief(await loadLedgerRows(), cfg.lastScopeLedger)
}
