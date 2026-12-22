import { ipcMain } from 'electron'
import { IPC } from '../../shared/types'
import type { StatsOptions } from '../../shared/stats'
import { buildStats, suggestPeriod } from './build'
import { exportStats } from './export'
import { inspectSourceFile } from '../data/sourceFile'

/**
 * 统计表生成（模块二）的 IPC。
 *
 * 基础数据的来源统一在 data/sourceFile 里，这里只做统计和导出。
 */
export function registerStatsIpc(): void {
  /** 算一遍统计，连同周期建议一起给界面 */
  ipcMain.handle(IPC.statsBuild, async (_e, opts: StatsOptions) => {
    const result = await buildStats(opts)
    return { result, period: await suggestPeriod(opts) }
  })

  ipcMain.handle(
    IPC.statsExport,
    async (
      _e,
      payload: { opts: StatsOptions; targetPath: string; period: string; source: string }
    ) => {
      // 导出时重新算一遍：界面上的预览可能是改选项之前算的，
      // 以导出那一刻的选项为准，避免"看到的和导出的不是一份"
      const result = await buildStats(payload.opts)

      // 周期留空就按数据里「整改期限」的范围自己算。
      // 「周报」里那个顺带导出统计表的按钮就是这么用的——
      // 那里没必要让用户再去管统计周期，那是统计页才关心的事
      let period = payload.period
      if (!period) {
        const p = await suggestPeriod(payload.opts)
        if (p) period = `${p.from} ~ ${p.to}`
      }

      return exportStats({
        targetPath: payload.targetPath,
        result,
        period,
        source: payload.source
      })
    }
  )
}

/**
 * 基础数据来源的查询/切换。统计页和提醒中心都用它，所以单独注册一次。
 */
export function registerSourceIpc(): void {
  /** 当前用的哪个文件、在不在、多少行 */
  ipcMain.handle(IPC.sourceInfo, () => inspectSourceFile())
}
