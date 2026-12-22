/**
 * 主进程与渲染进程共享的类型与常量。
 * 这里只放两端都要用的东西，不要引入 electron / node 依赖。
 */

import type { FilterRule, SavedFilter } from './filter'
import { OPEN_PROBLEM_STATUSES, createBuiltInRules } from './presets'
import {
  SEED_SCHEME_ID,
  createSeedDeptDisplayNames,
  createSeedPostAssignments,
  createSeedScheme
} from './seed'
import type { ReminderRule, ReminderSettings } from './reminder'
import { createDefaultReminderRules, createDefaultReminderSettings } from './reminder'

// ---------------------------------------------------------------------------
// 列名映射
// ---------------------------------------------------------------------------

/** 工作台认识的数据角色。键名固定，展示名可改。 */
export type ColumnRole =
  | 'index'
  | 'foundDate'
  | 'reporter'
  | 'source'
  | 'centerStation'
  | 'station'
  | 'area'
  | 'equipment'
  | 'profession'
  | 'problem'
  | 'severity'
  | 'description'
  | 'status'
  | 'measure'
  | 'responsibleDept'
  | 'cause'
  | 'suggestion'
  | 'monitorMeasure'
  | 'rectifyDept'
  | 'rectifier'
  | 'deadline'
  | 'actualDate'
  | 'overdue'
  | 'rejecter'
  | 'rejectReason'
  | 'dutyPost'

export interface ColumnRoleMeta {
  key: ColumnRole
  /** 界面展示的角色名 */
  label: string
  /** 取值为 true 的角色未映射时，依赖它的功能不可用 */
  required: boolean
  /** 一句话说明该角色在数据里承担什么 */
  hint: string
}

/**
 * 角色清单，顺序即设置中心里的展示顺序。
 * 默认列名取自 2026-09-14 那份真实导出，用户可随时改。
 */
export const COLUMN_ROLES: ColumnRoleMeta[] = [
  { key: 'index', label: '序号', required: true, hint: '每条记录的唯一标识，重点隐患关联用' },
  { key: 'foundDate', label: '发现时间', required: false, hint: '问题的发现日期' },
  { key: 'description', label: '问题描述', required: true, hint: '问题/隐患的具体内容，列表与 PPT 主文案' },
  { key: 'severity', label: '严重程度', required: false, hint: '轻微 / 一般 / 重要' },
  { key: 'profession', label: '专业', required: false, hint: '问题所属专业类别' },
  { key: 'status', label: '问题状态', required: false, hint: '问题已关闭 / 工单待执行 / 问题待分析 等' },
  { key: 'responsibleDept', label: '责任部门', required: false, hint: '「我负责的范围」按此列筛选' },
  { key: 'rectifyDept', label: '整改部门', required: false, hint: '统计 PPT 的分组维度之一' },
  { key: 'rectifier', label: '整改人', required: false, hint: '统计 PPT 的分组维度之一，也是提醒的备注' },
  { key: 'deadline', label: '整改期限', required: false, hint: '提醒中心的触发时间来源' },
  { key: 'dutyPost', label: '工单执行岗位', required: false, hint: '与整改人做对应关系对齐' },
  { key: 'centerStation', label: '所属中心站', required: false, hint: '片区归属' },
  { key: 'station', label: '站场', required: false, hint: '问题所在站场' },
  { key: 'measure', label: '临时管控措施', required: false, hint: '临时处置措施' },
  { key: 'monitorMeasure', label: '监控运行措施', required: false, hint: '监控运行阶段的措施' },
  { key: 'problem', label: '问题', required: false, hint: '问题分类' },
  { key: 'area', label: '区域', required: false, hint: '' },
  { key: 'equipment', label: '设备', required: false, hint: '' },
  { key: 'reporter', label: '上报人', required: false, hint: '' },
  { key: 'source', label: '问题来源', required: false, hint: '' },
  { key: 'cause', label: '原因分析', required: false, hint: '' },
  { key: 'suggestion', label: '处置建议', required: false, hint: '' },
  { key: 'actualDate', label: '实际整改时间', required: false, hint: '' },
  { key: 'overdue', label: '是否超期', required: false, hint: '' },
  { key: 'rejecter', label: '驳回人', required: false, hint: '' },
  { key: 'rejectReason', label: '驳回理由', required: false, hint: '' }
]

/** 首次启动时按真实导出预填的映射 */
export const DEFAULT_COLUMN_MAPPING: Record<ColumnRole, string> = Object.fromEntries(
  COLUMN_ROLES.map((r) => [r.key, r.label])
) as Record<ColumnRole, string>

// ---------------------------------------------------------------------------
// 我负责的范围
// ---------------------------------------------------------------------------

export interface ScopeScheme {
  id: string
  /** 方案名，如「方案A」 */
  name: string
  /** 我负责的责任部门 */
  responsibleDepts: string[]
  /** 我负责的整改部门 */
  rectifyDepts: string[]
}

export interface ScopeConfig {
  /** 当前启用的方案 id；null 表示未启用任何方案 */
  activeId: string | null
  schemes: ScopeScheme[]
}

// ---------------------------------------------------------------------------
// 岗位 → 整改人 对应关系
// ---------------------------------------------------------------------------

export interface PostAssignment {
  /** 工单执行岗位名（数据里出现过的原文） */
  dutyPost: string
  /** 数据里的整改部门，用于消歧（同名岗位在不同部门可能对应不同人） */
  rectifyDept: string
  /** 手工指定的整改人姓名 */
  rectifier: string
}

// ---------------------------------------------------------------------------
// 全局配置
// ---------------------------------------------------------------------------

/**
 * 「上次导入」的记忆。按表头指纹匹配——同一个系统的导出结构不变，
 * 换一批数据重新导入时能自动沿用上次选的表、上次用的预设。
 * 跟旧筛选工具的做法一致。
 */
export interface LastImportMemory {
  /** 表头指纹 */
  fingerprint: string
  /** 上次选中的工作表名 */
  selectedSheets: string[]
  /** 上次用的预设规则 id */
  ruleId: string | null
}

/**
 * 自动载入数据源。
 *
 * 用户固定把隐患清单导出到同一个文件夹，程序自己去读最新的那份——
 * 这样打开工作台就有数据，不用每次手动导入。
 */
export interface AutoImportConfig {
  enabled: boolean
  /** 导出到的文件夹 */
  folder: string
  /**
   * 文件名里包含这段文字才算数。
   * 那个文件夹里往往还有别的表（比如人员名单），不加筛选会读错文件。
   */
  nameFilter: string
  /** 上次自动载入的是哪个文件，用来判断有没有更新 */
  lastLoadedPath: string | null
  lastLoadedAt: string | null
}

export function createDefaultAutoImport(): AutoImportConfig {
  return {
    enabled: false,
    folder: '',
    nameFilter: '',
    lastLoadedPath: null,
    lastLoadedAt: null
  }
}

/**
 * 「隐患筛选」上一次导出到哪了。
 * 模块二（统计表）直接读这份文件——数据来源就是一份看得见的文件，
 * 不依赖任何内存里的状态，程序重启后照样能用。
 */
export interface LastFilterExport {
  path: string
  /** 导出时间，ISO */
  at: string
  /** 导出时的筛选规则名，界面上标出来让用户知道这份文件是什么 */
  ruleName: string
  rows: number
}

/**
 * 「部门显示名」对照表。
 *
 * 匹配（筛选、统计分组）**一律用数据里的原名**——改原名会让筛选筛不到数据
 * （比如台账写「部门G」有 45 条，名单里改成「部门G简称」就一条都匹配不上）。
 * 这张表只换**输出给人看的那个名字**：统计分组、导出的 Excel、PPT 上的标签。
 */
export interface DeptDisplayName {
  /** 数据里的部门原名，匹配用 */
  from: string
  /** 汇报材料里习惯的叫法 */
  to: string
}

export interface AppBehavior {
  /**
   * 关闭主窗口时的行为。
   * 'tray' = 收进托盘继续在后台跑（提醒要靠它）；'quit' = 直接退出程序。
   */
  closeAction: 'tray' | 'quit'
}

export interface AppConfig {
  /** 配置结构版本，将来做迁移用 */
  configVersion: number
  columnMapping: Record<ColumnRole, string>
  /**
   * 最近一次解析 Excel 时实际看到的列名。
   * 设置中心的列名映射下拉框用它做候选，这样不同批次的导出改版后
   * 用户能直接在下拉里选到新列名，而不用手打。
   */
  lastSeenColumns: string[]
  scope: ScopeConfig
  postAssignments: PostAssignment[]
  /** 「部门显示名」对照表：只换给人看的标签，不影响匹配 */
  deptDisplayNames: DeptDisplayName[]
  /** 预设筛选规则 */
  filterRules: FilterRule[]
  /**
   * 哪些问题状态算「未关闭」。
   * 内置规则「我负责的整改中隐患」和默认提醒规则的条件「属于未关闭的问题状态」都引用它；
   * 设置中心「我负责的范围」那一页可以增删。
   */
  openStatuses: string[]
  /** 「另存为」记录：基于某个预设 + 叠加了哪些条件 */
  savedFilters: SavedFilter[]
  /** 导出文件名模板，支持 {date} {time} {match} 占位符 */
  nameTemplate: string
  /** 上次导出到的目录，下次另存对话框默认定位到这里 */
  lastExportDir: string | null
  /** 上次导入的记忆 */
  lastImport: LastImportMemory | null
  /** 提醒规则 */
  reminderRules: ReminderRule[]
  /** 提醒设置 */
  reminderSettings: ReminderSettings
  /** 工作台行为（关窗口怎么办这类） */
  behavior: AppBehavior
  /** 自动载入数据源 */
  autoImport: AutoImportConfig
  /** 「隐患筛选」上次导出到哪了 */
  lastFilterExport: LastFilterExport | null
  /**
   * 「我负责的隐患台账」上次导出到哪了。
   *
   * 和 lastFilterExport 的区别：那份**只含未关闭**（工单待执行 / 已转隐患，用户的核心预设），
   * 用来提醒、出 PPT；这份**含我的部门下的全部状态**（包括已关闭），
   * 用来算闭环漏斗和按期整改率——那些指标没有"已完成"的记录就算不出来。
   */
  lastScopeLedger: LastFilterExport | null
  /** 「重点隐患PPT」上次用的模板在哪 */
  lastPptTemplate: string | null
  /** 「重点隐患PPT」上次上传的重点隐患跟踪表在哪 */
  lastPptKeyFile: string | null
  /** 新版汇报 PPT：上次用的监督台账在哪 */
  lastSupervisionFile: string | null
  /** 新版汇报 PPT：上次选的底稿（null = 用内置的那份 4 页底稿） */
  lastSupervisionTemplate: string | null
  /** 是否已走过首次引导 */
  onboardingDone: boolean
}

export function createDefaultConfig(): AppConfig {
  return {
    configVersion: 1,
    columnMapping: { ...DEFAULT_COLUMN_MAPPING },
    lastSeenColumns: [],
    // 首次运行直接带上预置的范围方案和岗位对应关系，省得手工录
    scope: { activeId: SEED_SCHEME_ID, schemes: [createSeedScheme()] },
    postAssignments: createSeedPostAssignments(),
    deptDisplayNames: createSeedDeptDisplayNames(),
    filterRules: createBuiltInRules(),
    openStatuses: [...OPEN_PROBLEM_STATUSES],
    savedFilters: [],
    nameTemplate: '',
    lastExportDir: null,
    lastImport: null,
    reminderRules: createDefaultReminderRules(),
    reminderSettings: createDefaultReminderSettings(),
    // 默认收进托盘：提醒要在后台生效，直接退出就收不到提醒了
    behavior: { closeAction: 'tray' },
    autoImport: createDefaultAutoImport(),
    lastFilterExport: null,
    lastScopeLedger: null,
    lastPptTemplate: null,
    lastPptKeyFile: null,
    lastSupervisionFile: null,
    lastSupervisionTemplate: null,
    onboardingDone: false
  }
}

// ---------------------------------------------------------------------------
// 窗口状态
// ---------------------------------------------------------------------------

export interface WindowState {
  maximized: boolean
  /** 无边框窗口最大化后，Windows 会盖住任务栏，需要自己留边距 */
  fullscreen: boolean
}

// ---------------------------------------------------------------------------
// IPC 通道名
// ---------------------------------------------------------------------------

export const IPC = {
  /** 程序版本号。侧栏要显示真实版本——写死的话，用户发诊断报告过来时版本对不上 */
  appVersion: 'app:version',

  // 窗口控制
  windowMinimize: 'window:minimize',
  windowToggleMaximize: 'window:toggle-maximize',
  windowClose: 'window:close',
  windowGetState: 'window:get-state',
  windowStateChanged: 'window:state-changed',

  // 配置
  configGet: 'config:get',
  configSave: 'config:save',
  configRevealFolder: 'config:reveal-folder',
  configPath: 'config:path',
  /** 把编在程序里的预置数据补回来 */
  configRestorePresets: 'config:restore-presets',
  /** 主进程发现磁盘上的配置被外部改过，推给界面刷新 */
  configChanged: 'config:changed',
  /** 「待办」首页：超期分级清单 + 闭环漏斗 + 关键指标 */
  todoHome: 'todo:home',

  /** 生成诊断报告（运行环境 + 文件状态 + 日志 + 界面截图） */
  diagGenerate: 'diag:generate',
  /** 在文件管理器里打开诊断报告所在文件夹 */
  diagReveal: 'diag:reveal',

  // 基础数据来源（「隐患筛选」上一次导出的文件）——统计页和提醒中心共用
  sourceInfo: 'source:info',

  // 对话框
  dialogPickExcel: 'dialog:pick-excel',
  dialogSaveExcel: 'dialog:save-excel',
  dialogPickFolder: 'dialog:pick-folder',
  /** 选一个 .pptx 模板 */
  dialogPickPptx: 'dialog:pick-pptx',
  /** 另存一个 .pptx */
  dialogSavePptx: 'dialog:save-pptx',

  // 数据源自动载入
  dataAutoLoad: 'data:auto-load',
  /** 看看导出文件夹里最新的文件叫什么（设置页做即时提示用） */
  dataPreviewNewest: 'data:preview-newest',
  /** 主进程自动载入了新数据，推给界面刷新 */
  dataChanged: 'data:changed',

  // 隐患筛选会话
  filterImport: 'filter:import',
  filterState: 'filter:get-state',
  filterSetSheet: 'filter:set-sheet',
  filterSetHeaderRow: 'filter:set-header-row',
  filterRun: 'filter:run',
  filterPage: 'filter:page',
  filterDistinct: 'filter:distinct',
  filterColumns: 'filter:columns',
  filterExport: 'filter:export',
  filterReset: 'filter:reset',
  /** 主进程主动通知渲染进程：会话变了 */
  filterChanged: 'filter:changed',

  // 提醒中心
  reminderOverview: 'reminder:overview',
  reminderRows: 'reminder:rows',
  reminderAckMissed: 'reminder:ack-missed',
  reminderAckAllMissed: 'reminder:ack-all-missed',
  reminderSetHandled: 'reminder:set-handled',
  reminderRebuild: 'reminder:rebuild',
  reminderTest: 'reminder:test',
  reminderSummaryNow: 'reminder:summary-now',
  reminderSetPaused: 'reminder:set-paused',
  /** 设置变了 → 重建排期 */
  reminderSettingsChanged: 'reminder:settings-changed',

  // 弹窗（弹窗窗口自己也用这几个）
  popupData: 'popup:data',
  popupAction: 'popup:action',

  // 统计表生成（模块二）
  statsBuild: 'stats:build',
  /** 模块一导出的那个文件还在不在、有多少行 */
  statsInspect: 'stats:inspect',
  statsExport: 'stats:export',

  // 重点隐患 PPT（模块三）
  /** 读模板结构：每页有哪些形状、能不能改标题 */
  pptInspectTemplate: 'ppt:inspect-template',
  /** 走一遍数据准备：筛范围、关联整改期限、算第2/3页 */
  pptPrepare: 'ppt:prepare',
  /** 真生成 pptx（调 Python 子进程） */
  pptGenerate: 'ppt:generate',
  /** 在文件管理器里定位生成的 pptx */
  pptRevealOutput: 'ppt:reveal-output',
  /** 新版汇报 PPT：读新版底稿（内置是 4 页那份） */
  pptInspectSupervisionTemplate: 'ppt:inspect-supervision-template',
  /** 新版汇报 PPT：读监督台账，算第 1 页的数 */
  pptPrepareSupervision: 'ppt:prepare-supervision',
  /** 新版汇报 PPT：只更新第 1 页 */
  pptGenerateSupervision: 'ppt:generate-supervision',
  /** 周报：一次生成 4 页（第 1 页监督助手 + 第 2–4 页重点隐患） */
  pptGenerateWeekly: 'ppt:generate-weekly'

} as const
