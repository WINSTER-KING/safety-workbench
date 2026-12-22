import { app, dialog, ipcMain, shell } from 'electron'
import { basename, dirname, join } from 'node:path'
import { IPC, type AppConfig, type WindowState } from '../shared/types'
import type { FilterQuery } from '../shared/data'
import { getConfigPath, loadConfig, restorePresets, saveConfig } from './store'
import * as filter from './filter/session'
import * as reminder from './reminder/engine'
import { closePopup, getPopupPayload } from './reminder/popup'
import { acknowledgeAllMissed, acknowledgeMissed, markHandled } from './reminder/state'
import { loadNewestNow, previewNewest } from './data/autoImport'
import { registerStatsIpc, registerSourceIpc } from './stats/ipc'
import { registerPptIpc } from './ppt/ipc'
import { generateDiagnostic } from './diagnostic'
import { buildTodoHome } from './todo/build'
import { buildSnapshot } from './archive/build'
import { writeSnapshot } from './archive/state'
import type { RowRef } from './data/rows'
import {
  closeWindow,
  getMainWindow,
  minimizeWindow,
  pushConfig,
  readWindowState,
  toggleMaximizeWindow
} from './window'

/**
 * 主进程侧的 IPC 注册。
 * 渲染进程只能通过 preload 暴露的这组方法访问主进程能力。
 */
export function registerIpc(): void {
  // --- 程序信息 -----------------------------------------------------------
  // 界面上的版本号要取真实的，不能写死——用户发诊断报告过来时，
  // 版本对不上会让排查判断错方向
  ipcMain.handle(IPC.appVersion, (): string => app.getVersion())

  // --- 窗口控制 -----------------------------------------------------------
  ipcMain.handle(IPC.windowMinimize, () => minimizeWindow())
  ipcMain.handle(IPC.windowToggleMaximize, () => toggleMaximizeWindow())
  ipcMain.handle(IPC.windowClose, () => closeWindow())
  ipcMain.handle(IPC.windowGetState, (): WindowState => {
    const win = getMainWindow()
    return win ? readWindowState(win) : { maximized: false, fullscreen: false }
  })

  // --- 配置 ---------------------------------------------------------------
  ipcMain.handle(IPC.configGet, async (): Promise<AppConfig> => loadConfig())

  ipcMain.handle(IPC.configSave, async (_e, next: AppConfig): Promise<AppConfig> => saveConfig(next))

  ipcMain.handle(IPC.configRevealFolder, () => {
    shell.showItemInFolder(getConfigPath())
  })

  // 显示「程序实际在读哪个文件」。
  // 排查"我改了配置怎么没生效"这类问题时，第一件要确认的事就是这个——
  // 有可能程序读的根本是另一个路径。
  ipcMain.handle(IPC.configPath, () => getConfigPath())

  ipcMain.handle(IPC.configRestorePresets, () => restorePresets())

  // --- 待办首页 -----------------------------------------------------------
  ipcMain.handle(IPC.todoHome, () => buildTodoHome())

  // --- 诊断报告 -----------------------------------------------------------
  ipcMain.handle(IPC.diagGenerate, () => generateDiagnostic())
  /** 直接打开报告所在的文件夹——用户要找的是"那个文件夹里的东西" */
  ipcMain.handle(IPC.diagReveal, async (_e, dir: string) => {
    await shell.openPath(dir)
  })

  ipcMain.handle(IPC.dialogPickFolder, async (): Promise<string | null> => {
    const options: Electron.OpenDialogOptions = {
      title: '选择隐患清单导出的文件夹',
      properties: ['openDirectory']
    }
    const win = getMainWindow()
    const ret = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (ret.canceled || ret.filePaths.length === 0) return null
    return ret.filePaths[0]
  })

  // --- 数据源自动载入 -----------------------------------------------------
  ipcMain.handle(IPC.dataAutoLoad, () => loadNewestNow())
  ipcMain.handle(IPC.dataPreviewNewest, (_e, folder: string, filter: string) =>
    previewNewest(folder, filter)
  )

  // 统计表生成（模块二）的通道放在单独文件里，免得这个文件越来越长
  registerStatsIpc()
  // 基础数据来源的查询（统计页和提醒中心共用）
  registerSourceIpc()
  // 重点隐患 PPT（模块三）
  registerPptIpc()

  // --- 文件选择 -----------------------------------------------------------
  ipcMain.handle(IPC.dialogPickExcel, async (): Promise<string | null> => {
    const options: Electron.OpenDialogOptions = {
      title: '选择数据文件',
      properties: ['openFile'],
      filters: [
        { name: 'Excel 工作簿', extensions: ['xlsx', 'xlsm', 'xls'] },
        { name: '所有文件', extensions: ['*'] }
      ]
    }
    const win = getMainWindow()
    const ret = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (ret.canceled || ret.filePaths.length === 0) return null
    return ret.filePaths[0]
  })

  /** 选 PPT 模板 */
  ipcMain.handle(IPC.dialogPickPptx, async (): Promise<string | null> => {
    const options: Electron.OpenDialogOptions = {
      title: '选择 PPT 模板',
      properties: ['openFile'],
      filters: [{ name: 'PowerPoint 演示文稿', extensions: ['pptx'] }]
    }
    const win = getMainWindow()
    const ret = win
      ? await dialog.showOpenDialog(win, options)
      : await dialog.showOpenDialog(options)
    if (ret.canceled || ret.filePaths.length === 0) return null
    return ret.filePaths[0]
  })

  /** 另存 PPT */
  ipcMain.handle(
    IPC.dialogSavePptx,
    async (_e, suggestedName: string, defaultDir: string | null): Promise<string | null> => {
      const options: Electron.SaveDialogOptions = {
        title: '生成重点隐患 PPT',
        defaultPath: buildDefaultPath(defaultDir, suggestedName),
        filters: [{ name: 'PowerPoint 演示文稿', extensions: ['pptx'] }]
      }
      const win = getMainWindow()
      const ret = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (ret.canceled || !ret.filePath) return null
      return ret.filePath
    }
  )

  ipcMain.handle(
    IPC.dialogSaveExcel,
    async (_e, suggestedName: string, defaultDir: string | null): Promise<string | null> => {
      const options: Electron.SaveDialogOptions = {
        title: '导出筛选结果',
        defaultPath: buildDefaultPath(defaultDir, suggestedName),
        filters: [{ name: 'Excel 工作簿', extensions: ['xlsx'] }]
      }
      const win = getMainWindow()
      const ret = win
        ? await dialog.showSaveDialog(win, options)
        : await dialog.showSaveDialog(options)
      if (ret.canceled || !ret.filePath) return null
      return ret.filePath
    }
  )

  // --- 隐患筛选会话 -------------------------------------------------------
  ipcMain.handle(IPC.filterImport, async (_e, filePath: string) => {
    const state = await filter.importFile(filePath)
    // 把这次见到的列名记进配置，设置中心的列名映射下拉框要用
    const cfg = await loadConfig()
    await saveConfig({ ...cfg, lastSeenColumns: state.imported?.allColumns ?? [] })
    return state
  })

  ipcMain.handle(IPC.filterState, () => filter.getState())

  ipcMain.handle(IPC.filterSetSheet, (_e, name: string, enabled: boolean) =>
    filter.setSheetEnabled(name, enabled)
  )

  ipcMain.handle(IPC.filterSetHeaderRow, (_e, name: string, row: number) =>
    filter.setHeaderRow(name, row)
  )

  ipcMain.handle(IPC.filterRun, (_e, query: FilterQuery) =>
    filter.run(query.conditions, query.combinator)
  )

  ipcMain.handle(
    IPC.filterPage,
    (_e, pageNo: number, pageSize: number, sortColumn: string | null, sortDir: 'asc' | 'desc') =>
      filter.page(pageNo, pageSize, sortColumn, sortDir)
  )

  ipcMain.handle(IPC.filterDistinct, (_e, header: string) => filter.distinct(header))

  ipcMain.handle(IPC.filterColumns, () => filter.columnList())

  ipcMain.handle(IPC.filterExport, async (_e, targetPath: string) => {
    const r = await filter.exportTo(targetPath)
    // 记下导出到哪了：统计和提醒都直接读这份文件，
    // 所以路径必须持久化，不能只留在内存里
    const cfg = await loadConfig()
    const at = new Date().toISOString()
    const ruleName = cfg.filterRules.find((x) => x.id === cfg.lastImport?.ruleId)?.name ?? ''

    // 一并导出「我负责的隐患台账」（我的部门 + 全部状态）。
    // 闭环漏斗和闭环率要用它——那份「只含未关闭」的明细里
    // 没有已关闭的记录，任何跟"完成"有关的指标都算不出来。
    let ledger: { path: string; rows: number } | null = null
    let ledgerRows: RowRef[] = []
    try {
      ledgerRows = filter.scopeLedgerRows()
      const ledgerPath = join(dirname(r.targetPath), LEDGER_FILE_NAME)
      await filter.exportRows(ledgerRows, ledgerPath)
      ledger = { path: ledgerPath, rows: ledgerRows.length }
      console.log(`[导出] 台账 ${ledgerRows.length} 行 → ${ledgerPath}`)
    } catch (e) {
      // 台账导不出来不该让整次导出失败：主交付是上面那份筛选结果
      console.warn(`[导出] 台账没导出来：${(e as Error).message}`)
    }

    const saved = await saveConfig({
      ...cfg,
      lastExportDir: dirname(r.targetPath),
      lastFilterExport: { path: r.targetPath, at, ruleName, rows: r.keptRows },
      ...(ledger
        ? {
            lastScopeLedger: {
              path: ledger.path,
              at,
              ruleName: '我负责的范围（全部状态）',
              rows: ledger.rows
            }
          }
        : {})
    })

    // 留一份历史快照。「待办」首页的"与上期对比"靠它——
    // 之前每次导出都是覆盖式的，所以任何跟时间有关的分析都做不了
    try {
      await writeSnapshot(
        buildSnapshot({
          at,
          sourceFile: basename(r.targetPath),
          ruleName,
          pending: r.keptRows,
          ledgerRows
        })
      )
    } catch (e) {
      console.warn(`[存档] 快照没写成功：${(e as Error).message}`)
    }

    // 主动推给界面：刚导出的这份文件，其它模块要立刻用上，
    // 不能让它们还拿着旧的配置（否则会出现"明明导过了还说没导"）
    pushConfig(saved)
    // 数据源换了，提醒的排期要重算——否则提醒的还是上一批隐患
    await reminder.rebuild()
    return r
  })

  ipcMain.handle(IPC.filterReset, () => {
    filter.reset()
  })

  // --- 提醒中心 -----------------------------------------------------------
  ipcMain.handle(IPC.reminderOverview, () => reminder.buildOverview())
  ipcMain.handle(IPC.reminderRows, () => reminder.buildReminderRows())

  ipcMain.handle(IPC.reminderAckMissed, async (_e, key: string, advance: string) => {
    await acknowledgeMissed(key, advance)
  })
  ipcMain.handle(IPC.reminderAckAllMissed, () => acknowledgeAllMissed())

  ipcMain.handle(IPC.reminderSetHandled, async (_e, key: string, handled: boolean) => {
    await markHandled(key, handled)
    await reminder.rebuild()
  })

  ipcMain.handle(IPC.reminderRebuild, () => reminder.rebuild())

  ipcMain.handle(IPC.reminderTest, () => reminder.testFire())
  ipcMain.handle(IPC.reminderSummaryNow, () => reminder.fireSummaryNow())
  ipcMain.handle(IPC.reminderSetPaused, (_e, paused: boolean) => reminder.setPaused(paused))

  /** 设置变了（免打扰、提示音、规则…）要重建排期 */
  ipcMain.handle(IPC.reminderSettingsChanged, async () => {
    await reminder.rebuild()
  })

  // --- 弹窗 ---------------------------------------------------------------
  ipcMain.handle(IPC.popupData, (_e, id: string) => getPopupPayload(id))
  ipcMain.handle(
    IPC.popupAction,
    async (_e, id: string, action: string, payload?: unknown) => {
      if (action === 'close') {
        closePopup(id)
        return
      }
      if (action === 'snooze') {
        const minutes = Number(payload) || 30
        const p = getPopupPayload(id)
        const r = p?.reminders?.[0]
        if (r) await reminder.snooze(r, minutes)
        closePopup(id)
        return
      }
      if (action === 'done') {
        // 标记这条隐患已处理，之后不再提醒
        const p = getPopupPayload(id)
        for (const r of p?.reminders ?? []) await markHandled(r.key, true)
        await reminder.rebuild()
        closePopup(id)
        return
      }
    }
  )
}

/** 「我负责的隐患台账」固定叫这个名字，和筛选结果放在同一个目录 */
const LEDGER_FILE_NAME = '我负责的隐患台账.xlsx'

/** 把「上次导出目录」和「建议文件名」拼成另存对话框的初始路径 */
function buildDefaultPath(dir: string | null, name: string): string | undefined {
  if (!name) return dir || undefined
  if (!dir) return name
  return `${dir.replace(/[\\/]+$/, '')}\\${name}`
}
