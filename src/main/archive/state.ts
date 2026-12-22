import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { ArchiveEntry, ArchiveSnapshot } from '../../shared/todo'

/**
 * 历史存档。
 *
 * 每次模块一导出时留一份**汇总快照**（不复制 Excel 明细）——这样：
 *   - 历史几乎不占空间（一份几百字节）
 *   - 存档目录里不会重复堆业务数据
 *   - 「这个月比上个月」这类比较才有依据
 *
 * 之前每次导出都是一张覆盖式的快照，导完就顶掉上一份，
 * 所以任何"跟时间有关"的分析都做不了。
 */

/** 存档根目录 */
function archiveDir(): string {
  return join(app.getPath('userData'), '存档')
}

/** 留多少份。一天导好几次也不会撑爆，同时够看一年的趋势 */
const KEEP = 400

function fileStamp(at: string): string {
  // 2026-09-18T09:30:00.000Z → 20260918-093000
  const d = new Date(at)
  const p = (n: number): string => String(n).padStart(2, '0')
  return (
    `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
    `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
  )
}

/**
 * 写一份存档。
 *
 * 同一次导出如果重复调用（用户点了两次），后一份会覆盖前一份——
 * 文件名精确到秒，同秒内重复写就是同一件事，覆盖掉正好。
 */
export async function writeSnapshot(snapshot: ArchiveSnapshot): Promise<string> {
  const dir = archiveDir()
  await fs.mkdir(dir, { recursive: true })
  const file = join(dir, `${fileStamp(snapshot.at)}.json`)
  await fs.writeFile(file, JSON.stringify(snapshot, null, 2), 'utf-8')
  await prune()
  return file
}

/** 读全部存档，按时间**从新到旧**排 */
export async function listSnapshots(): Promise<ArchiveEntry[]> {
  const dir = archiveDir()
  let names: string[]
  try {
    names = await fs.readdir(dir)
  } catch {
    return []
  }

  const out: ArchiveEntry[] = []
  for (const name of names) {
    if (!name.endsWith('.json')) continue
    try {
      const text = await fs.readFile(join(dir, name), 'utf-8')
      const snap = JSON.parse(text) as ArchiveSnapshot
      // 老版本的存档可能缺字段，缺 at 的直接跳过——没有时间就没法比较
      if (!snap || typeof snap.at !== 'string') continue
      out.push({ file: name, at: snap.at, snapshot: snap })
    } catch {
      // 单个读坏了不影响其它：历史是"有最好，没有也能用"的东西
    }
  }
  return out.sort((a, b) => b.at.localeCompare(a.at))
}

/** 超出上限就把最旧的删掉 */
async function prune(): Promise<void> {
  try {
    const entries = await listSnapshots()
    for (const e of entries.slice(KEEP)) {
      await fs.rm(join(archiveDir(), e.file), { force: true })
    }
  } catch {
    // 清不掉就算了，不影响主流程
  }
}
