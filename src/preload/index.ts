import { contextBridge, ipcRenderer } from 'electron'
import { IPC, type AppConfig, type WindowState } from '../shared/types'
import type { FilterPage, FilterQuery, FilterRunResult, FilterSessionState } from '../shared/data'
import type { ReminderOverview, ReminderRow } from '../shared/reminder'
import type { StatsOptions, StatsResult } from '../shared/stats'
import type {
  PptPrepareSummary,
  PptResult,
  SupervisionSummary,
  WeeklyGeneratePayload
} from '../shared/ppt'
import type { TodoHomeData } from '../shared/todo'

/** 模板里一个形状的概况 */
interface PptTemplateShape {
  name: string
  kind: string
  text?: string
  hasTable: boolean
  hasChart: boolean
  chartSeries?: string[]
}

/** 模板概况，主进程 ppt/generate.ts 里算的。 */
interface PptTemplateRef {
  index: number
  titleShape: string | null
  title: string
  hasTable: boolean
  hasChart: boolean
  shapes: PptTemplateShape[]
}

/** 读模板的结果：每页结构 + 实际用的是哪份模板 */
interface PptTemplateInfo {
  path: string
  /** 是不是内置的那份模板 */
  builtIn: boolean
  slides: PptTemplateRef[]
}

/** 弹窗窗口要显示的内容。和主进程 reminder/popup.ts 里的结构对应。 */
export interface PopupPayload {
  kind: 'single' | 'batch' | 'summary'
  reminders?: import('../shared/reminder').DueReminder[]
  summary?: import('../shared/reminder').SummaryPayload
}

/**
 * 暴露给渲染进程的唯一样口。
 * 渲染进程拿不到 node / electron，只能用这里列出的方法。
 */
const api = {
  /** 程序版本号，界面上要显示真实的那个 */
  appVersion: (): Promise<string> => ipcRenderer.invoke(IPC.appVersion),

  window: {
    minimize: (): Promise<void> => ipcRenderer.invoke(IPC.windowMinimize),
    toggleMaximize: (): Promise<void> => ipcRenderer.invoke(IPC.windowToggleMaximize),
    close: (): Promise<void> => ipcRenderer.invoke(IPC.windowClose),
    getState: (): Promise<WindowState> => ipcRenderer.invoke(IPC.windowGetState),
    /** 订阅窗口最大化/还原状态，返回退订函数 */
    onStateChanged: (cb: (state: WindowState) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: WindowState): void => cb(state)
      ipcRenderer.on(IPC.windowStateChanged, listener)
      return () => {
        ipcRenderer.off(IPC.windowStateChanged, listener)
      }
    }
  },

  config: {
    get: (): Promise<AppConfig> => ipcRenderer.invoke(IPC.configGet),
    save: (config: AppConfig): Promise<AppConfig> => ipcRenderer.invoke(IPC.configSave, config),
    revealFolder: (): Promise<void> => ipcRenderer.invoke(IPC.configRevealFolder),
    path: (): Promise<string> => ipcRenderer.invoke(IPC.configPath),
    restorePresets: (): Promise<AppConfig> => ipcRenderer.invoke(IPC.configRestorePresets),
    /** 主进程发现磁盘上的配置被外部改过时会推过来，返回退订函数 */
    onChanged: (cb: (config: AppConfig) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, config: AppConfig): void => cb(config)
      ipcRenderer.on(IPC.configChanged, listener)
      return () => {
        ipcRenderer.off(IPC.configChanged, listener)
      }
    }
  },

  /** 「待办」首页 */
  todo: {
    home: (): Promise<TodoHomeData> => ipcRenderer.invoke(IPC.todoHome)
  },

  /** 诊断报告：出问题时生成一份给开发看的东西 */
  diag: {
    generate: (): Promise<{ dir: string; files: string[] }> =>
      ipcRenderer.invoke(IPC.diagGenerate),
    reveal: (dir: string): Promise<void> => ipcRenderer.invoke(IPC.diagReveal, dir)
  },

  dialog: {
    pickExcel: (): Promise<string | null> => ipcRenderer.invoke(IPC.dialogPickExcel),
    pickFolder: (): Promise<string | null> => ipcRenderer.invoke(IPC.dialogPickFolder),
    pickPptx: (): Promise<string | null> => ipcRenderer.invoke(IPC.dialogPickPptx),
    saveExcel: (suggestedName: string, defaultDir: string | null): Promise<string | null> =>
      ipcRenderer.invoke(IPC.dialogSaveExcel, suggestedName, defaultDir),
    savePptx: (suggestedName: string, defaultDir: string | null): Promise<string | null> =>
      ipcRenderer.invoke(IPC.dialogSavePptx, suggestedName, defaultDir)
  },

  data: {
    /** 手动触发一次自动载入，无条件读最新的那份 */
    autoLoad: (): Promise<{ loaded: boolean; path?: string; reason?: string }> =>
      ipcRenderer.invoke(IPC.dataAutoLoad),
    /** 看看导出文件夹里最新的文件叫什么，null 表示没找到 */
    previewNewest: (folder: string, filter: string): Promise<string | null> =>
      ipcRenderer.invoke(IPC.dataPreviewNewest, folder, filter),
    /** 主进程自动载入了新数据会推过来，返回退订函数 */
    onChanged: (cb: (reason: string) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, reason: string): void => cb(reason)
      ipcRenderer.on(IPC.dataChanged, listener)
      return () => {
        ipcRenderer.off(IPC.dataChanged, listener)
      }
    }
  },

  filter: {
    import: (filePath: string): Promise<FilterSessionState> =>
      ipcRenderer.invoke(IPC.filterImport, filePath),
    getState: (): Promise<FilterSessionState> => ipcRenderer.invoke(IPC.filterState),
    setSheet: (name: string, enabled: boolean): Promise<FilterSessionState> =>
      ipcRenderer.invoke(IPC.filterSetSheet, name, enabled),
    setHeaderRow: (name: string, row: number): Promise<FilterSessionState> =>
      ipcRenderer.invoke(IPC.filterSetHeaderRow, name, row),
    run: (query: FilterQuery): Promise<FilterRunResult> => ipcRenderer.invoke(IPC.filterRun, query),
    page: (
      pageNo: number,
      pageSize: number,
      sortColumn: string | null,
      sortDir: 'asc' | 'desc'
    ): Promise<FilterPage> =>
      ipcRenderer.invoke(IPC.filterPage, pageNo, pageSize, sortColumn, sortDir),
    distinct: (header: string): Promise<string[]> =>
      ipcRenderer.invoke(IPC.filterDistinct, header),
    columns: (): Promise<string[]> => ipcRenderer.invoke(IPC.filterColumns),
    export: (targetPath: string): Promise<{ targetPath: string; keptRows: number }> =>
      ipcRenderer.invoke(IPC.filterExport, targetPath),
    reset: (): Promise<void> => ipcRenderer.invoke(IPC.filterReset)
  },

  reminder: {
    overview: (): Promise<ReminderOverview> => ipcRenderer.invoke(IPC.reminderOverview),
    rows: (): Promise<ReminderRow[]> => ipcRenderer.invoke(IPC.reminderRows),
    ackMissed: (key: string, advance: string): Promise<void> =>
      ipcRenderer.invoke(IPC.reminderAckMissed, key, advance),
    ackAllMissed: (): Promise<void> => ipcRenderer.invoke(IPC.reminderAckAllMissed),
    setHandled: (key: string, handled: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.reminderSetHandled, key, handled),
    rebuild: (): Promise<void> => ipcRenderer.invoke(IPC.reminderRebuild),
    test: (): Promise<void> => ipcRenderer.invoke(IPC.reminderTest),
    summaryNow: (): Promise<void> => ipcRenderer.invoke(IPC.reminderSummaryNow),
    setPaused: (paused: boolean): Promise<void> =>
      ipcRenderer.invoke(IPC.reminderSetPaused, paused),
    /** 设置改过之后调用，重建排期 */
    settingsChanged: (): Promise<void> => ipcRenderer.invoke(IPC.reminderSettingsChanged)
  },

  popup: {
    data: (id: string): Promise<PopupPayload | null> => ipcRenderer.invoke(IPC.popupData, id),
    action: (id: string, action: string, payload?: unknown): Promise<void> =>
      ipcRenderer.invoke(IPC.popupAction, id, action, payload)
  },

  /** 所有模块的基础数据来源：模块一导出的那个文件 */
  source: {
    info: (): Promise<{
      path: string | null
      fileName: string
      exists: boolean
      rows: number
      exportedAt: string | null
      ruleName: string
      error?: string
    }> => ipcRenderer.invoke(IPC.sourceInfo)
  },

  stats: {
    /** 算一遍统计，连同周期建议一起返回 */
    build: (
      opts: StatsOptions
    ): Promise<{ result: StatsResult; period: { from: string; to: string } | null }> =>
      ipcRenderer.invoke(IPC.statsBuild, opts),
    export: (payload: {
      opts: StatsOptions
      targetPath: string
      period: string
      source: string
    }): Promise<{ targetPath: string }> => ipcRenderer.invoke(IPC.statsExport, payload)
  },

  ppt: {
    /**
     * 选完模板就调一次：看每页有什么、标题能不能改。
     * 传 null 表示没选过，会用内置模板（返回里 builtIn 为 true）。
     */
    inspectTemplate: (templatePath: string | null): Promise<PptTemplateInfo> =>
      ipcRenderer.invoke(IPC.pptInspectTemplate, templatePath),
    /** 走一遍数据准备：筛范围、关联整改期限、算第2/3页 */
    prepare: (keyFilePath: string): Promise<PptPrepareSummary> =>
      ipcRenderer.invoke(IPC.pptPrepare, keyFilePath),
    generate: (payload: {
      keyFilePath: string
      templatePath: string | null
      outputPath: string
      titles?: Partial<Record<'page1' | 'page2' | 'page3', string>>
    }): Promise<PptResult> => ipcRenderer.invoke(IPC.pptGenerate, payload),
    revealOutput: (outputPath: string): Promise<void> =>
      ipcRenderer.invoke(IPC.pptRevealOutput, outputPath),
    /** 新版汇报 PPT：读新版底稿（内置是 4 页那份） */
    inspectSupervisionTemplate: (templatePath: string | null): Promise<PptTemplateInfo> =>
      ipcRenderer.invoke(IPC.pptInspectSupervisionTemplate, templatePath),
    /** 新版汇报 PPT：读监督台账，算第 1 页的数 */
    prepareSupervision: (ledgerPath: string): Promise<SupervisionSummary> =>
      ipcRenderer.invoke(IPC.pptPrepareSupervision, ledgerPath),
    /** 新版汇报 PPT：只更新第 1 页，其余页保持底稿原样 */
    generateSupervision: (payload: {
      ledgerPath: string
      templatePath: string | null
      outputPath: string
      manualTotal: string
    }): Promise<PptResult> => ipcRenderer.invoke(IPC.pptGenerateSupervision, payload),
    /** 周报：一次生成 4 页（第 1 页监督助手 + 第 2–4 页重点隐患） */
    generateWeekly: (payload: WeeklyGeneratePayload): Promise<PptResult> =>
      ipcRenderer.invoke(IPC.pptGenerateWeekly, payload)
  }
}

contextBridge.exposeInMainWorld('api', api)
