import { promises as fs } from 'node:fs'
import { existsSync } from 'node:fs'
import { basename, dirname, extname, join } from 'node:path'
import { app } from 'electron'
import { spawn } from 'node:child_process'
import { getCachedConfig, patchConfig } from '../store'
import type {
  PptJob,
  PptPage,
  PptPrepareSummary,
  PptResult,
  SupervisionSummary,
  WeeklyGeneratePayload
} from '../../shared/ppt'
import {
  EMPTY_DEADLINE_TEXT,
  SUPERVISION_SLIDE_KEYWORD,
  computeSupervisionTotals
} from '../../shared/ppt'
import { loadSourceRows } from '../data/sourceFile'
import { readWorkbook } from '../excel/read'
import { buildStats, myScopeDepts } from '../stats/build'
import { cellAt, type RowRef } from '../data/rows'
import { displayText, toDate } from '../../shared/values'
import { loadSupervisionSummary } from '../supervision/ledger'

/**
 * 重点隐患 PPT（模块三）。
 *
 * 职责只有一个：**把模块二算好的统计、以及从重点隐患跟踪转出来的表格，
 * 按模板设定好的位置放进去**。统计不在自己这里重算（走模块二同一份计算），
 * 关联补齐之外的逻辑一概不做。
 *
 * 实际的 pptx 操作交给 Python 子进程（python-pptx）——
 * Node 端没有能可靠「按模板编辑现有 pptx」的库。
 */

/** 第1页要的 6 列 */
const CLOSED_HEADERS = ['发现时间', '站场', '问题描述', '临时管控措施', '整改期限', '目前进度']

/**
 * 把「重点隐患跟踪」转成第1页要的闭环系统表格。
 *
 * 两件事，都是用户明确要求的：
 *   1. **先按「整改部门」筛出我负责的部门**，范围外的整条不要
 *   2. 重点隐患跟踪**没有「整改期限」这一列**，要用「问题描述」去模块一
 *      导出的数据里关联出来——这正是"从模块一的表格里提取整改期限"。
 */
async function buildPage1(keyFilePath: string): Promise<{
  headers: string[]
  rows: string[][]
  /** 每一行的整改期限有没有关联上，顺序和 rows 对应 */
  matched: boolean[]
  filled: number
  missing: number
  excluded: Map<string, number>
}> {
  const cfg = getCachedConfig()
  const src = await loadSourceRows()
  if (!src.exists) {
    throw new Error(src.error ?? '读不到「隐患筛选」导出的文件，无法提取整改期限。')
  }

  // 我负责的整改部门。和统计共用同一份名单，口径不会跑偏。
  const scopeDepts = myScopeDepts()
  const useScope = scopeDepts.size > 0

  // 问题描述 → 主表里那一行。同名可能有多条，取第一条。
  const byDesc = new Map<string, RowRef>()
  for (const row of src.rows) {
    const d = displayText(cellAt(row, cfg.columnMapping['description'] ?? '') ?? null).trim()
    if (d && !byDesc.has(d)) byDesc.set(d, row)
  }

  const keyWb = await readWorkbook(keyFilePath)
  const mapped = cfg.columnMapping

  const rows: string[][] = []
  const matchedFlags: boolean[] = []
  let filled = 0
  let missing = 0
  const excluded = new Map<string, number>()

  for (const sheet of keyWb.sheets) {
    const idx = (name: string): number => (name ? sheet.headers.indexOf(name) : -1)
    const iFound = idx(mapped['foundDate'])
    const iStation = idx(mapped['station'])
    const iDesc = idx(mapped['description'])
    const iMeasure = idx(mapped['measure'])
    const iDept = idx(mapped['rectifyDept'])
    // 「目前进度」是重点隐患跟踪的列名，不在角色映射里，直接按名字找
    const iProgress = sheet.headers.includes('目前进度')
      ? sheet.headers.indexOf('目前进度')
      : idx(mapped['monitorMeasure'])

    // 找不到「整改部门」这一列时**必须报错停下**，不能当成"筛完一条不剩"。
    // 那样用户拿到的是一张空表，还看不出哪里不对——正是之前踩过的静默偏差。
    if (useScope && iDept < 0) {
      throw new Error(
        `「重点隐患跟踪」里找不到「${mapped['rectifyDept'] || '整改部门'}」这一列，` +
          '没法按我负责的部门筛选。请在「设置中心 → 列名映射」里核对整改部门对应的是哪一列。'
      )
    }

    for (const r of sheet.rows) {
      const desc = iDesc >= 0 ? displayText(r.cells[iDesc] ?? null).trim() : ''
      if (!desc) continue

      // 只留我负责的整改部门，再往下填
      if (useScope) {
        const dept = displayText(r.cells[iDept] ?? null).trim()
        if (!scopeDepts.has(dept)) {
          const key = dept || '（整改部门为空）'
          excluded.set(key, (excluded.get(key) ?? 0) + 1)
          continue
        }
      }

      // 整改期限：从模块一的数据里关联出来
      let deadline = ''
      const hit = byDesc.get(desc)
      if (hit) {
        const v = toDate(cellAt(hit, cfg.columnMapping['deadline'] ?? '') ?? null)
        if (v) {
          deadline = displayText(v)
          filled++
        }
      }
      const matched = !!deadline
      if (!matched) missing++

      rows.push([
        iFound >= 0 ? displayText(r.cells[iFound] ?? null) : '',
        iStation >= 0 ? displayText(r.cells[iStation] ?? null) : '',
        desc,
        iMeasure >= 0 ? displayText(r.cells[iMeasure] ?? null) : '',
        // 暂时没定整改期限的，PPT 里用「/」占位，不留空——空格子
        // 看着像"忘了填"，一个斜杠才读得出"还没定"的意思（用户定的）
        matched ? deadline : EMPTY_DEADLINE_TEXT,
        iProgress >= 0 ? displayText(r.cells[iProgress] ?? null) : ''
      ])
      matchedFlags.push(matched)
    }
  }

  return { headers: CLOSED_HEADERS, rows, matched: matchedFlags, filled, missing, excluded }
}

export async function prepare(keyFilePath: string): Promise<PptPrepareSummary> {
  const page1 = await buildPage1(keyFilePath)

  // 第2、3页：走模块二那同一份统计（不重算口径，也不依赖模块二导出的文件）
  const stats = await buildStats({ onlyMyScope: true, useMapping: true })
  if (stats.problem) throw new Error(stats.problem)

  return {
    headers: page1.headers,
    rows: page1.rows.map((cells, i) => ({ cells, deadlineMatched: page1.matched[i] })),
    page2: stats.byPerson.groups.map((g) => ({ name: g.name, count: g.count })),
    page3: stats.byDept.groups.map((g) => ({ name: g.name, count: g.count })),
    filledDeadline: page1.filled,
    missingDeadline: page1.missing,
    excludedDepts: [...page1.excluded.entries()]
      .map(([name, count]) => ({ name, count }))
      // 条数多的排前面；相同按名字排，保证每次结果顺序一致
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN')),
    sourceFile: stats.sourceFile,
    keyFile: basename(keyFilePath)
  }
}

// ---------------------------------------------------------------------------
// 调用 Python 子进程
// ---------------------------------------------------------------------------

/** pptgen.exe 放在哪：打包后在 resources/pptgen 里，开发时在 python/pptgen/dist/pptgen 下 */
export function sidecarPath(): string {
  const exe = process.platform === 'win32' ? 'pptgen.exe' : 'pptgen'
  return app.isPackaged
    ? join(process.resourcesPath, 'pptgen', exe)
    : // PyInstaller onedir 的产物是 dist/pptgen/pptgen.exe，外面还有一层同名目录
      join(app.getAppPath(), 'python', 'pptgen', 'dist', 'pptgen', exe)
}

/** 内嵌的模板文件名，随应用一起分发（electron-builder.yml 里 extraResources 带过去） */
const BUILT_IN_TEMPLATE = 'ppt-template.pptx'

/** 内置模板在哪：打包后在 resources 根下，开发时在项目的 resources 目录里 */
export function builtInTemplatePath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, BUILT_IN_TEMPLATE)
    : join(app.getAppPath(), 'resources', BUILT_IN_TEMPLATE)
}

/**
 * 定下这次用哪份模板。
 *
 * 没选过模板（或者上次选的那个被删了、挪走了）就**回退到内置的那份**——
 * 用户当初把模板交进来就是为了不用每次挑。他自己选过的还在，就优先用他的。
 */
export function resolveTemplate(configured: string | null | undefined): {
  path: string
  builtIn: boolean
} {
  if (configured) {
    try {
      if (existsSync(configured)) return { path: configured, builtIn: false }
    } catch {
      // 路径里有非法字符之类的，当作没配，走内置
    }
  }
  return { path: builtInTemplatePath(), builtIn: true }
}

export async function runGenerator(job: PptJob): Promise<PptResult> {
  const raw = await runSidecar([await jobPathOf(job)])
  const line = raw.split('\n').filter(Boolean).pop() ?? ''
  try {
    return JSON.parse(line) as PptResult
  } catch {
    throw new Error(`PPT 生成程序没有返回结果。\n输出：${raw.slice(0, 500)}`)
  }
}

/**
 * pptgen.exe 不在。
 *
 * 单独一个类，好让调用方把它和"生成失败"区分开——这两种情况用户要做的事
 * 完全不一样：一个是开发环境没打包，一个是文件被占用。
 */
class SidecarMissing extends Error {
  constructor(exePath: string) {
    super(
      `没找到 PPT 生成程序：\n${exePath}\n\n` +
        '开发环境下需要先在 python/pptgen 里执行 python build.py 打包出 pptgen.exe。'
    )
  }
}

async function runSidecar(args: string[]): Promise<string> {
  const exe = sidecarPath()
  try {
    await fs.access(exe)
  } catch {
    throw new SidecarMissing(exe)
  }
  return new Promise<string>((resolve, reject) => {
    const child = spawn(exe, args, { windowsHide: true })
    let out = ''
    let err = ''
    // 子进程按 UTF-8 写（它自己强制过）；这里必须同样按 UTF-8 读，
    // 否则结果里的中文全乱、JSON 也解析不出来
    child.stdout.on('data', (d: Buffer) => (out += d.toString('utf-8')))
    child.stderr.on('data', (d: Buffer) => (err += d.toString('utf-8')))
    child.on('error', reject)
    child.on('close', () => {
      if (err.trim()) console.error('[pptx]', err.trim())
      resolve(out.trim())
    })
  })
}

/** 作业文件写到临时目录 */
async function jobPathOf(job: PptJob): Promise<string> {
  const p = join(app.getPath('temp'), `ppt-job-${Date.now()}.json`)
  await fs.mkdir(dirname(p), { recursive: true })
  await fs.writeFile(p, JSON.stringify(job, null, 2), 'utf-8')
  return p
}

// ---------------------------------------------------------------------------
// 读模板
// ---------------------------------------------------------------------------

export interface TemplateShapeInfo {
  name: string
  kind: string
  text?: string
  hasTable: boolean
  hasChart: boolean
  /** 图表里的系列名，用来照模板原来的系列名填数据 */
  chartSeries?: string[]
}

export interface TemplateSlide {
  index: number
  /** 标题所在形状的名字；模板里没有可改的标题时是 null */
  titleShape: string | null
  /** 模板里现在的标题文字 */
  title: string
  hasTable: boolean
  hasChart: boolean
  /** 这一页的全部形状。新版第 1 页要靠它认出「文本框 1」和图表 */
  shapes: TemplateShapeInfo[]
}

/** 读模板的结果：除了每页的结构，还要告诉界面实际用的是哪份模板 */
export interface TemplateInfo {
  /** 实际用的模板路径 */
  path: string
  /** 是不是内置的那份（用户没选过，或者选的那份已经不在了） */
  builtIn: boolean
  slides: TemplateSlide[]
}

/**
 * 新版汇报材料的内置底稿。
 *
 * 4 页：第 1 页「一、HSE监督助手」（这个功能要更新的），第 2–4 页是原来
 * 重点隐患那三页。它和老的三页模板是两份东西，所以单独一个内置文件，
 * 不去动原来的 ppt-template.pptx。
 */
const BUILT_IN_SUPERVISION_TEMPLATE = 'report-template.pptx'

export function builtInSupervisionTemplatePath(): string {
  return app.isPackaged
    ? join(process.resourcesPath, BUILT_IN_SUPERVISION_TEMPLATE)
    : join(app.getAppPath(), 'resources', BUILT_IN_SUPERVISION_TEMPLATE)
}

export function resolveSupervisionTemplate(configured: string | null | undefined): {
  path: string
  builtIn: boolean
} {
  if (configured) {
    try {
      if (existsSync(configured)) return { path: configured, builtIn: false }
    } catch {
      // 路径里有非法字符之类的，当作没配，走内置
    }
  }
  return { path: builtInSupervisionTemplatePath(), builtIn: true }
}

/**
 * 读模板结构。
 *
 * 标题形状**靠类型认**，不写死名字：三页里带文字的 TEXT_BOX 就是标题
 * （装饰圆角矩形和"隐患问题督办"都是 AUTO_SHAPE）。
 * 写死「文本框 4」在换模板后就失效了。
 *
 * 传 null / 不存在的路径就落到内置模板上，界面据此显示「内置模板」。
 */
export async function inspectTemplate(configured: string | null): Promise<TemplateInfo> {
  const { path, builtIn } = resolveTemplate(configured)
  return inspectTemplateAt(path, builtIn, 'ppt-template.pptx')
}

/** 新版汇报 PPT 用的底稿（内置是 4 页那份） */
export async function inspectSupervisionTemplate(configured: string | null): Promise<TemplateInfo> {
  const { path, builtIn } = resolveSupervisionTemplate(configured)
  return inspectTemplateAt(path, builtIn, BUILT_IN_SUPERVISION_TEMPLATE)
}

async function inspectTemplateAt(
  path: string,
  builtIn: boolean,
  builtInName: string
): Promise<TemplateInfo> {
  try {
    await fs.access(path)
  } catch {
    throw new Error(
      builtIn
        ? `没找到内置模板：\n${path}\n\n开发环境下确认 resources/${builtInName} 在。`
        : `模板文件不在了：\n${path}\n\n请重新选一份，或者点「用内置模板」。`
    )
  }

  const raw = await runSidecar(['--inspect', path])
  const line = raw.split('\n').filter(Boolean).pop() ?? ''
  let parsed: {
    ok: boolean
    error?: string
    slides?: {
      index: number
      shapes: {
        name: string
        kind: string
        text?: string
        hasTable: boolean
        hasChart: boolean
        chartSeries?: string[]
      }[]
    }[]
  }
  try {
    parsed = JSON.parse(line)
  } catch {
    throw new Error(`模板读不出结果。输出：${raw.slice(0, 300)}`)
  }
  if (!parsed.ok || !parsed.slides) {
    throw new Error(parsed.error ?? '模板读不出来，确认选的是 .pptx 文件。')
  }

  const slides: TemplateSlide[] = parsed.slides.map((s) => {
    const titleShape = s.shapes.find((x) => x.kind.includes('TEXT_BOX') && x.text) ?? null
    return {
      index: s.index,
      titleShape: titleShape?.name ?? null,
      title: titleShape?.text ?? '',
      hasTable: s.shapes.some((x) => x.hasTable),
      hasChart: s.shapes.some((x) => x.hasChart),
      shapes: s.shapes.map((x) => ({
        name: x.name,
        kind: x.kind,
        text: x.text,
        hasTable: x.hasTable,
        hasChart: x.hasChart,
        chartSeries: x.chartSeries
      }))
    }
  })
  return { path, builtIn, slides }
}

type LegacyTitles = Partial<Record<'page1' | 'page2' | 'page3', string>>

/**
 * 重点隐患那三页的页面作业（重点隐患表格 + 按责任人 + 按部门）。
 *
 * offset = 这三页的第一页在本模板里的下标：
 *   老的三页模板从 0 开始；新版四页底稿前面多了「HSE 监督助手」一页，从 1 开始。
 */
function legacyPages(
  data: PptPrepareSummary,
  tpl: TemplateInfo,
  offset: number,
  titles?: LegacyTitles
): PptPage[] {
  const slides = tpl.slides
  const shapeOf = (i: number): string | undefined => slides[offset + i]?.titleShape ?? undefined
  const page = (i: number, title: string | undefined): string | undefined =>
    title && shapeOf(i) ? title : undefined

  return [
    {
      slideIndex: offset,
      title: page(0, titles?.page1),
      titleShape: shapeOf(0),
      table: { headers: data.headers, rows: data.rows.map((r) => r.cells) }
    },
    {
      slideIndex: offset + 1,
      title: page(1, titles?.page2),
      titleShape: shapeOf(1),
      table: {
        headers: ['隐患整改责任人', '数量'],
        rows: data.page2.map((g) => [g.name, g.count])
      },
      chart: {
        categories: data.page2.map((g) => g.name),
        values: data.page2.map((g) => g.count)
      }
    },
    {
      slideIndex: offset + 2,
      title: page(2, titles?.page3),
      titleShape: shapeOf(2),
      table: {
        headers: ['整改部门', '数量'],
        rows: data.page3.map((g) => [g.name, g.count])
      },
      chart: {
        categories: data.page3.map((g) => g.name),
        values: data.page3.map((g) => g.count)
      }
    }
  ]
}

export async function generate(
  keyFilePath: string,
  configuredTemplate: string | null,
  outputPath: string,
  titles?: Partial<Record<'page1' | 'page2' | 'page3', string>>
): Promise<PptResult> {
  const data = await prepare(keyFilePath)

  // 标题形状从模板里认出来；标题文字用界面上给的，没给就保持模板原样
  let tpl: TemplateInfo
  try {
    tpl = await inspectTemplate(configuredTemplate)
  } catch (e) {
    if (e instanceof SidecarMissing) {
      return { ok: false, errorCode: 'sidecar-missing', error: e.message }
    }
    throw e
  }
  const templatePath = tpl.path
  const pages = legacyPages(data, tpl, 0, titles)

  let result: PptResult
  try {
    result = await runGenerator({
      templatePath,
      outputPath,
      pages
    })
  } catch (e) {
    if (e instanceof SidecarMissing) {
      return { ok: false, errorCode: 'sidecar-missing', error: e.message }
    }
    throw e
  }

  if (result.ok) {
    await patchConfig({
      // 用的是内置模板就**不写进配置**：那个路径在开发和打包后不一样，
      // 存下来下次反而会指向一个不存在的位置
      ...(tpl.builtIn ? {} : { lastPptTemplate: templatePath }),
      lastPptKeyFile: keyFilePath,
      lastExportDir: dirname(outputPath)
    })
  }
  return result
}

export function ensurePptxExt(p: string): string {
  return extname(p).toLowerCase() === '.pptx' ? p : `${p}.pptx`
}

// ---------------------------------------------------------------------------
// 新版汇报 PPT：只更新第 1 页（HSE 监督助手）
// ---------------------------------------------------------------------------

/** 在模板里认出「HSE 监督助手」那一页：带图表，且正文里有「监督助手」 */
export function findSupervisionSlide(tpl: TemplateInfo): TemplateSlide | null {
  return (
    tpl.slides.find(
      (s) =>
        s.hasChart && s.shapes.some((sh) => (sh.text ?? '').includes(SUPERVISION_SLIDE_KEYWORD))
    ) ?? null
  )
}

export async function prepareSupervision(ledgerPath: string): Promise<SupervisionSummary> {
  return loadSupervisionSummary(ledgerPath)
}

export interface SupervisionGeneratePayload {
  ledgerPath: string
  /** null 表示用内置的新版底稿 */
  templatePath: string | null
  outputPath: string
  /** 界面手填的「今年累计检查问题隐患」（项） */
  manualTotal: string
}

/** 第 1 页「HSE 监督助手」的页面作业：7 个数字 + 按整改人的双系列图 */
function buildSupervisionPage(
  tpl: TemplateInfo,
  data: SupervisionSummary,
  manualTotal: string
): PptPage {
  const totals = computeSupervisionTotals(manualTotal, data.pending)
  if (!totals) {
    const cleaned = manualTotal.trim()
    throw new Error(
      cleaned
        ? `第 1 页手填的「今年累计检查问题隐患」填得不对（当前「${cleaned}」）：要填整数，而且不能小于待整改数 ${data.pending} 条。`
        : '第 1 页手填的「今年累计检查问题隐患」还没填。'
    )
  }
  const slide = findSupervisionSlide(tpl)
  if (!slide) {
    throw new Error(
      '这份模板里没有「HSE 监督助手」那一页（要有带图表的第 1 页）。\n' +
        '请用新版汇报材料（如 闭环系统12.11.pptx），或者点「用内置底稿」。'
    )
  }

  const numberShape = slide.shapes.find((sh) => (sh.text ?? '').includes('待整改'))
  if (!numberShape) {
    throw new Error('模板第 1 页里找不到写着「待整改隐患…」的那个文本框，没法填数字。')
  }
  const chartShape = slide.shapes.find((sh) => sh.hasChart)
  if (!chartShape) throw new Error('模板第 1 页里找不到图表。')

  const names = chartShape.chartSeries ?? []
  const seriesName1 = names[0] || '待整改问题数量'
  const seriesName2 = names[1] || '超期问题数量'

  return {
    slideIndex: slide.index,
    numbers: {
      shapeName: numberShape.name,
      // 顺序 = 模板那段文字里数字出现的顺序：
      // 待整改 / 累计 / 已整改 / 整改率 / 超期 / 生产 / 施工
      values: [
        data.pending,
        totals.total,
        totals.rectified,
        totals.rate,
        data.overdue,
        data.overdueProd,
        data.overdueConstr
      ]
    },
    chart: {
      categories: data.byPerson.map((p) => p.name),
      series: [
        { name: seriesName1, values: data.byPerson.map((p) => p.pending) },
        // 超期为 0 的人留空（不是 0）——模板里原来就是这样，图上不挂一串 0
        { name: seriesName2, values: data.byPerson.map((p) => (p.overdue > 0 ? p.overdue : null)) }
      ]
    }
  }
}

/**
 * 只改模板的第 1 页，其余页原样保留。
 *
 * 用户是拿上一版 PPT 当底稿的（第 2–4 页是他那边最新的内容），
 * 所以这里绝不能去动别的页——只发一条 slideIndex = 第 1 页的作业。
 */
export async function generateSupervision(payload: SupervisionGeneratePayload): Promise<PptResult> {
  const data = await loadSupervisionSummary(payload.ledgerPath)

  let tpl: TemplateInfo
  try {
    tpl = await inspectSupervisionTemplate(payload.templatePath)
  } catch (e) {
    if (e instanceof SidecarMissing) {
      return { ok: false, errorCode: 'sidecar-missing', error: e.message }
    }
    throw e
  }

  const pages = [buildSupervisionPage(tpl, data, payload.manualTotal)]

  let result: PptResult
  try {
    result = await runGenerator({ templatePath: tpl.path, outputPath: payload.outputPath, pages })
  } catch (e) {
    if (e instanceof SidecarMissing) {
      return { ok: false, errorCode: 'sidecar-missing', error: e.message }
    }
    throw e
  }

  if (result.ok) {
    await patchConfig({
      ...(tpl.builtIn ? {} : { lastSupervisionTemplate: tpl.path }),
      lastSupervisionFile: payload.ledgerPath,
      lastExportDir: dirname(payload.outputPath)
    })
  }
  return result
}

// ---------------------------------------------------------------------------
// 周报：一次把 4 页都生成出来
// ---------------------------------------------------------------------------

/**
 * 周报：第 1 页 HSE 监督助手 + 第 2–4 页重点隐患三页，一次生成。
 *
 * 第 1 页用监督台账；第 2–4 页走原来那套（重点隐患跟踪 + 模块一导出 + 统计）。
 */
export async function generateWeekly(payload: WeeklyGeneratePayload): Promise<PptResult> {
  const sup = await loadSupervisionSummary(payload.ledgerPath)
  const data = await prepare(payload.keyFilePath)

  let tpl: TemplateInfo
  try {
    tpl = await inspectSupervisionTemplate(payload.templatePath)
  } catch (e) {
    if (e instanceof SidecarMissing) {
      return { ok: false, errorCode: 'sidecar-missing', error: e.message }
    }
    throw e
  }

  const supPage = buildSupervisionPage(tpl, sup, payload.manualTotal)
  const offset = supPage.slideIndex + 1
  if (tpl.slides.length < offset + 3) {
    throw new Error(
      '这份底稿页数不够：周报要 4 页（第 1 页 HSE 监督助手 + 重点隐患三页）。\n' +
        '请用新版汇报材料，或者点「用内置底稿」。'
    )
  }

  const pages: PptPage[] = [supPage, ...legacyPages(data, tpl, offset, payload.titles)]

  let result: PptResult
  try {
    result = await runGenerator({ templatePath: tpl.path, outputPath: payload.outputPath, pages })
  } catch (e) {
    if (e instanceof SidecarMissing) {
      return { ok: false, errorCode: 'sidecar-missing', error: e.message }
    }
    throw e
  }

  if (result.ok) {
    await patchConfig({
      ...(tpl.builtIn ? {} : { lastSupervisionTemplate: tpl.path }),
      lastSupervisionFile: payload.ledgerPath,
      lastPptKeyFile: payload.keyFilePath,
      lastExportDir: dirname(payload.outputPath)
    })
  }
  return result
}
