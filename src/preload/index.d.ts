import type { AppConfig, WindowState } from '../shared/types'
import type { FilterPage, FilterQuery, FilterRunResult, FilterSessionState } from '../shared/data'
import type {
  DueReminder,
  ReminderOverview,
  ReminderRow,
  SummaryPayload
} from '../shared/reminder'
import type { PeriodSuggestion, StatsOptions, StatsResult } from '../shared/stats'
import type {
  PptPrepareSummary,
  PptResult,
  SupervisionSummary,
  WeeklyGeneratePayload
} from '../shared/ppt'
import type { TodoHomeData } from '../shared/todo'

/** 模板里一个形状的概况 */
export interface PptTemplateShape {
  name: string
  kind: string
  text?: string
  hasTable: boolean
  hasChart: boolean
  chartSeries?: string[]
}

/** 模板里一页的概况，主进程 ppt/generate.ts 里算的。 */
export interface PptTemplateRef {
  index: number
  titleShape: string | null
  title: string
  hasTable: boolean
  hasChart: boolean
  shapes: PptTemplateShape[]
}

/** 读模板的结果：每页结构 + 实际用的是哪份模板 */
export interface PptTemplateInfo {
  path: string
  /** 是不是内置的那份（没选过模板，或选的那份已经不在了） */
  builtIn: boolean
  slides: PptTemplateRef[]
}

export interface PopupPayload {
  kind: 'single' | 'batch' | 'summary'
  reminders?: DueReminder[]
  summary?: SummaryPayload
}

export interface WorkbenchApi {
  /** 程序版本号 */
  appVersion(): Promise<string>

  window: {
    minimize(): Promise<void>
    toggleMaximize(): Promise<void>
    close(): Promise<void>
    getState(): Promise<WindowState>
    onStateChanged(cb: (state: WindowState) => void): () => void
  }
  config: {
    get(): Promise<AppConfig>
    save(config: AppConfig): Promise<AppConfig>
    revealFolder(): Promise<void>
    path(): Promise<string>
    restorePresets(): Promise<AppConfig>
    onChanged(cb: (config: AppConfig) => void): () => void
  }
  /** 「待办」首页 */
  todo: {
    home(): Promise<TodoHomeData>
  }
  /** 诊断报告：出问题时生成一份给开发看的东西 */
  diag: {
    generate(): Promise<{ dir: string; files: string[] }>
    reveal(dir: string): Promise<void>
  }
  dialog: {
    pickExcel(): Promise<string | null>
    pickFolder(): Promise<string | null>
    pickPptx(): Promise<string | null>
    saveExcel(suggestedName: string, defaultDir: string | null): Promise<string | null>
    savePptx(suggestedName: string, defaultDir: string | null): Promise<string | null>
  }
  data: {
    autoLoad(): Promise<{ loaded: boolean; path?: string; reason?: string }>
    previewNewest(folder: string, filter: string): Promise<string | null>
    onChanged(cb: (reason: string) => void): () => void
  }
  filter: {
    import(filePath: string): Promise<FilterSessionState>
    getState(): Promise<FilterSessionState>
    setSheet(name: string, enabled: boolean): Promise<FilterSessionState>
    setHeaderRow(name: string, row: number): Promise<FilterSessionState>
    run(query: FilterQuery): Promise<FilterRunResult>
    page(
      pageNo: number,
      pageSize: number,
      sortColumn: string | null,
      sortDir: 'asc' | 'desc'
    ): Promise<FilterPage>
    distinct(header: string): Promise<string[]>
    columns(): Promise<string[]>
    export(targetPath: string): Promise<{ targetPath: string; keptRows: number }>
    reset(): Promise<void>
  }
  reminder: {
    overview(): Promise<ReminderOverview>
    rows(): Promise<ReminderRow[]>
    ackMissed(key: string, advance: string): Promise<void>
    ackAllMissed(): Promise<void>
    setHandled(key: string, handled: boolean): Promise<void>
    rebuild(): Promise<void>
    test(): Promise<void>
    summaryNow(): Promise<void>
    setPaused(paused: boolean): Promise<void>
    settingsChanged(): Promise<void>
  }
  popup: {
    data(id: string): Promise<PopupPayload | null>
    action(id: string, action: string, payload?: unknown): Promise<void>
  }
  /** 所有模块的基础数据来源：模块一导出的那个文件 */
  source: {
    info(): Promise<{
      path: string | null
      fileName: string
      exists: boolean
      rows: number
      exportedAt: string | null
      ruleName: string
      error?: string
    }>
  }
  stats: {
    build(
      opts: StatsOptions
    ): Promise<{ result: StatsResult; period: PeriodSuggestion | null }>
    export(payload: {
      opts: StatsOptions
      targetPath: string
      period: string
      source: string
    }): Promise<{ targetPath: string }>
  }
  ppt: {
    inspectTemplate(templatePath: string | null): Promise<PptTemplateInfo>
    prepare(keyFilePath: string): Promise<PptPrepareSummary>
    generate(payload: {
      keyFilePath: string
      /** null 表示用内置模板 */
      templatePath: string | null
      outputPath: string
      titles?: Partial<Record<'page1' | 'page2' | 'page3', string>>
    }): Promise<PptResult>
    revealOutput(outputPath: string): Promise<void>
    /** 新版汇报 PPT：读新版底稿（内置是 4 页那份） */
    inspectSupervisionTemplate(templatePath: string | null): Promise<PptTemplateInfo>
    /** 新版汇报 PPT：读监督台账，算第 1 页的数 */
    prepareSupervision(ledgerPath: string): Promise<SupervisionSummary>
    /** 新版汇报 PPT：只更新第 1 页，其余页保持底稿原样 */
    generateSupervision(payload: {
      ledgerPath: string
      templatePath: string | null
      outputPath: string
      manualTotal: string
    }): Promise<PptResult>
    /** 周报：一次生成 4 页（第 1 页监督助手 + 第 2–4 页重点隐患） */
    generateWeekly(payload: WeeklyGeneratePayload): Promise<PptResult>
  }
}

declare global {
  interface Window {
    api: WorkbenchApi
  }
}
