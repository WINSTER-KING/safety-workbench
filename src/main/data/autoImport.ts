import { promises as fs } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { getCachedConfig, patchConfig } from '../store'
import * as data from './session'

/**
 * 自动载入数据源。
 *
 * 用户固定把隐患清单导出到同一个文件夹，程序自己读最新的那份：
 * 打开工作台就有数据，不用每次手动导入；导出了新一版，
 * 切回窗口时也会自动跟上。
 *
 * 两条规矩：
 *   - 启动时手上有数据就不动（那是用户刚导的）
 *   - 切回窗口时只替换**来自自动载入文件夹**的文件；
 *     用户从别处手动导入的，不去动它
 */

export interface AutoLoadResult {
  /** 这次有没有真的载入 */
  loaded: boolean
  path?: string
  /** 没载入的原因，界面和日志里用 */
  reason?: string
}

const EXCEL_EXT = new Set(['.xlsx', '.xlsm'])

interface Candidate {
  path: string
  name: string
  mtime: number
}

/** 在指定文件夹里找最新的、名字匹配的 Excel */
export async function findNewestExport(
  folder: string,
  nameFilter: string
): Promise<Candidate | null> {
  if (!folder) return null
  let entries: string[]
  try {
    entries = await fs.readdir(folder)
  } catch (e) {
    console.error(`[自动载入] 读不到文件夹 ${folder}：${(e as Error).message}`)
    return null
  }

  const filter = nameFilter.trim()
  const candidates: Candidate[] = []
  for (const name of entries) {
    // Excel 打开文件时会留一个 ~$ 开头的锁文件，别把它当成数据
    if (name.startsWith('~$')) continue
    if (!EXCEL_EXT.has(extname(name).toLowerCase())) continue
    if (filter && !name.includes(filter)) continue
    const p = join(folder, name)
    try {
      const st = await fs.stat(p)
      if (!st.isFile()) continue
      candidates.push({ path: p, name, mtime: st.mtimeMs })
    } catch {
      /* 读不到就跳过 */
    }
  }

  if (candidates.length === 0) return null
  candidates.sort((a, b) => b.mtime - a.mtime)
  return candidates[0]
}

/** 当前手上这份是哪来的（路径 + 修改时间） */
async function currentFile(): Promise<{ path: string; mtime: number } | null> {
  const wb = data.getWorkbook()
  if (!wb) return null
  try {
    const st = await fs.stat(wb.filePath)
    return { path: wb.filePath, mtime: st.mtimeMs }
  } catch {
    return { path: wb.filePath, mtime: 0 }
  }
}

async function rememberLoaded(path: string, mtime: number): Promise<void> {
  const cfg = getCachedConfig()
  await patchConfig({
    autoImport: {
      ...cfg.autoImport,
      lastLoadedPath: path,
      lastLoadedAt: new Date(mtime).toISOString()
    }
  })
}

async function loadFrom(c: Candidate): Promise<AutoLoadResult> {
  try {
    await data.importFile(c.path)
    await rememberLoaded(c.path, c.mtime)
    console.log(`[自动载入] 已载入：${c.name}`)
    return { loaded: true, path: c.path, reason: `已载入 ${c.name}` }
  } catch (e) {
    const msg = (e as Error).message
    console.error(`[自动载入] 载入 ${c.name} 失败：${msg}`)
    return { loaded: false, reason: msg }
  }
}

/** 启动时调用：手上没有数据就自动载入最新的那份 */
export async function autoLoadOnStartup(): Promise<AutoLoadResult> {
  const cfg = getCachedConfig().autoImport
  if (!cfg.enabled) return { loaded: false, reason: '未启用自动载入' }
  if (!cfg.folder) return { loaded: false, reason: '还没设置导出文件夹' }
  if (data.hasData()) return { loaded: false, reason: '已经有数据了' }

  const newest = await findNewestExport(cfg.folder, cfg.nameFilter)
  if (!newest) return { loaded: false, reason: notFoundReason(cfg.nameFilter) }
  return loadFrom(newest)
}

/**
 * 切回窗口时调用：看看有没有更新的一版。
 * 只替换来自自动载入文件夹的文件——用户从别处手动导入的不去动。
 */
export async function checkForNewer(): Promise<AutoLoadResult> {
  const cfg = getCachedConfig().autoImport
  if (!cfg.enabled || !cfg.folder) return { loaded: false }

  const cur = await currentFile()
  if (!cur) {
    // 手上没数据（比如刚启动时文件夹还没准备好），补上
    return autoLoadOnStartup()
  }

  // 当前这份是从别处手动导入的，不自动替换
  if (!sameFolder(dirname(cur.path), cfg.folder)) {
    return { loaded: false, reason: '当前数据不是从导出文件夹载入的' }
  }

  const newest = await findNewestExport(cfg.folder, cfg.nameFilter)
  if (!newest) return { loaded: false, reason: notFoundReason(cfg.nameFilter) }

  // 还是同一份、时间也没变
  if (newest.path === cur.path && newest.mtime <= cur.mtime) {
    return { loaded: false, reason: '已是最新' }
  }

  const r = await loadFrom(newest)
  if (r.loaded) r.reason = `已自动载入新导出的文件：${basename(newest.path)}`
  return r
}

/** 比较两个文件夹是不是同一个。Windows 路径里正反斜杠混用很常见，统一了再比。 */
function sameFolder(a: string, b: string): boolean {
  const norm = (s: string): string =>
    s.replace(/[\\/]+$/, '').replace(/\//g, '\\').toLowerCase()
  return norm(a) === norm(b)
}

function notFoundReason(nameFilter: string): string {
  return nameFilter
    ? `导出文件夹里没找到名字含「${nameFilter}」的 Excel`
    : '导出文件夹里没找到 Excel 文件'
}

/**
 * 手动触发：无条件载入导出文件夹里最新的那份。
 * 界面上点「立即载入」用它——用户明确要求了就别再判断"是不是最新"。
 */
export async function loadNewestNow(): Promise<AutoLoadResult> {
  const cfg = getCachedConfig().autoImport
  if (!cfg.folder) return { loaded: false, reason: '还没设置导出文件夹' }
  const newest = await findNewestExport(cfg.folder, cfg.nameFilter)
  if (!newest) return { loaded: false, reason: notFoundReason(cfg.nameFilter) }
  return loadFrom(newest)
}

/** 看看导出文件夹里有没有东西，设置页用来做即时提示 */
export async function previewNewest(folder: string, nameFilter: string): Promise<string | null> {
  const c = await findNewestExport(folder, nameFilter)
  return c ? c.name : null
}
