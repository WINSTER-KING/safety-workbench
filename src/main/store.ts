import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type {
  AppConfig,
  AutoImportConfig,
  LastFilterExport,
  LastImportMemory
} from '../shared/types'
import { COLUMN_ROLES, createDefaultAutoImport, createDefaultConfig } from '../shared/types'
import {
  ADDED_RECTIFY_DEPTS,
  SEED_RECTIFY_DEPTS,
  SEED_SCHEME_ID,
  SEED_SCHEME_NAME,
  createSeedDeptDisplayNames,
  createSeedPostAssignments,
  createSeedScheme
} from '../shared/seed'
import type { Condition, FilterRule, SavedFilter } from '../shared/filter'
import { CONDITION_KINDS } from '../shared/filter'
import type { Advance, ReminderRule, ReminderSettings, RepeatKind } from '../shared/reminder'
import {
  createDefaultReminderRules,
  createDefaultReminderSettings,
  normalizeAdvances
} from '../shared/reminder'
import {
  OPEN_PROBLEM_STATUSES,
  createBuiltInRules,
  upgradeOpenStatusCondition
} from '../shared/presets'

/**
 * 全局配置的持久化。
 * 文件放在 userData 目录，卸载重装/升级都不会动它（配置不丢）。
 */

let cached: AppConfig | null = null

/** 上次读盘时文件的修改时间，用来判断磁盘上的内容有没有被外部改过 */
let cachedMtime = 0

/** 配置版本号。每次内容真的变了就 +1，界面据此决定要不要刷新。 */
let revision = 0

/** 串行化写入，避免连点保存时两个写操作交叉 */
let writeChain: Promise<void> = Promise.resolve()

function configPath(): string {
  return join(app.getPath('userData'), 'config.json')
}

async function fileMtime(): Promise<number> {
  try {
    return (await fs.stat(configPath())).mtimeMs
  } catch {
    return 0
  }
}

function normalizeStringList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
}

const KNOWN_KINDS = new Set(CONDITION_KINDS.map((k) => k.kind))

/** 条件从磁盘读回来后做一遍规整，坏数据宁可丢掉也不能让界面崩掉 */
function normalizeCondition(raw: unknown, index: number): Condition | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Partial<Condition>
  if (typeof c.kind !== 'string' || !KNOWN_KINDS.has(c.kind as Condition['kind'])) return null
  return {
    id: typeof c.id === 'string' && c.id ? c.id : `c${index}`,
    kind: c.kind as Condition['kind'],
    column: typeof c.column === 'string' ? c.column : '',
    value: typeof c.value === 'string' ? c.value : undefined,
    numberOp: c.numberOp,
    dateFrom: typeof c.dateFrom === 'string' ? c.dateFrom : undefined,
    dateTo: typeof c.dateTo === 'string' ? c.dateTo : undefined,
    picked: Array.isArray(c.picked) ? normalizeStringList(c.picked) : undefined,
    scopeField: c.scopeField
  }
}

function normalizeRulesCondition(conditions: unknown): Condition[] {
  if (!Array.isArray(conditions)) return []
  return conditions
    .map((c, i) => normalizeCondition(c, i))
    .filter((c): c is Condition => c !== null)
}

/**
 * 预设规则：内置的必须一直在。
 * 用户改了内置规则的条件就保留他改的，但 id 和 builtIn 标记强制归位，
 * 否则改一次名字就再也找不回这条内置规则了。
 */
function normalizeFilterRules(raw: unknown): FilterRule[] {
  const builtIns = createBuiltInRules()
  const byId = new Map(builtIns.map((r) => [r.id, r]))
  const custom: FilterRule[] = []

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue
      const r = item as Partial<FilterRule>
      if (typeof r.id !== 'string' || !r.id) continue
      const builtin = byId.get(r.id)
      if (builtin) {
        const conditions =
          Array.isArray(r.conditions) && r.conditions.length > 0
            ? normalizeRulesCondition(r.conditions)
            : builtin.conditions
        byId.set(r.id, {
          ...builtin,
          // 名字和条件允许改，说明文字始终用内置的
          name: typeof r.name === 'string' && r.name ? r.name : builtin.name,
          combinator: r.combinator === 'or' ? 'or' : 'and',
          // 老配置里「问题状态 等于 工单待执行」自动补上「已转隐患」
          conditions:
            r.id === 'builtin-scope-open' ? upgradeOpenStatusCondition(conditions) : conditions
        })
      } else {
        custom.push({
          id: r.id,
          name: typeof r.name === 'string' && r.name ? r.name : '未命名规则',
          combinator: r.combinator === 'or' ? 'or' : 'and',
          conditions: normalizeRulesCondition(r.conditions)
        })
      }
    }
  }

  // 内置的排前面，自定义的按原顺序跟在后面
  return [...builtIns.map((b) => byId.get(b.id)!), ...custom]
}

function normalizeSavedFilters(raw: unknown): SavedFilter[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((s): s is Partial<SavedFilter> => !!s && typeof s === 'object' && typeof s.id === 'string')
    .map((s) => ({
      id: s.id!,
      name: typeof s.name === 'string' && s.name ? s.name : '未命名记录',
      baseRuleId: typeof s.baseRuleId === 'string' ? s.baseRuleId : null,
      baseRuleName: typeof s.baseRuleName === 'string' ? s.baseRuleName : '',
      extraConditions: normalizeRulesCondition(s.extraConditions),
      createdAt: typeof s.createdAt === 'string' ? s.createdAt : new Date().toISOString(),
      lastExportDir: typeof s.lastExportDir === 'string' ? s.lastExportDir : undefined,
      lastMatchCount: typeof s.lastMatchCount === 'number' ? s.lastMatchCount : undefined
    }))
}

function normalizeLastImport(raw: unknown): LastImportMemory | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Partial<LastImportMemory>
  if (typeof m.fingerprint !== 'string' || !m.fingerprint) return null
  return {
    fingerprint: m.fingerprint,
    selectedSheets: normalizeStringList(m.selectedSheets),
    ruleId: typeof m.ruleId === 'string' ? m.ruleId : null
  }
}

const REPEAT_VALUES = new Set<RepeatKind>(['none', 'daily', 'weekly', 'weekdays', 'monthly'])

function normalizeAdvance(raw: unknown): Advance | null {
  if (!raw || typeof raw !== 'object') return null
  const a = raw as Partial<Advance>
  const num = (v: unknown): number => {
    const n = Math.floor(Number(v))
    return Number.isFinite(n) && n > 0 ? Math.min(9999, n) : 0
  }
  return { month: num(a.month), day: num(a.day), hour: num(a.hour), minute: num(a.minute) }
}

function normalizeReminderRules(raw: unknown): ReminderRule[] {
  if (!Array.isArray(raw) || raw.length === 0) return createDefaultReminderRules()
  const out: ReminderRule[] = []
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue
    const rule = r as Partial<ReminderRule>
    if (typeof rule.id !== 'string' || !rule.id) continue
    const advances = Array.isArray(rule.advances)
      ? rule.advances.map(normalizeAdvance).filter((a): a is Advance => a !== null)
      : []
    out.push({
      id: rule.id,
      name: typeof rule.name === 'string' && rule.name ? rule.name : '未命名规则',
      enabled: rule.enabled !== false,
      note: typeof rule.note === 'string' ? rule.note : undefined,
      combinator: rule.combinator === 'or' ? 'or' : 'and',
      conditions:
        rule.id === 'reminder-scope-open'
          ? upgradeOpenStatusCondition(normalizeRulesCondition(rule.conditions))
          : normalizeRulesCondition(rule.conditions),
      // 归一化后至少有一个提前量，否则这条规则永远不会触发
      advances: normalizeAdvances(advances),
      repeat: REPEAT_VALUES.has(rule.repeat as RepeatKind)
        ? (rule.repeat as RepeatKind)
        : 'none',
      repeatCount:
        typeof rule.repeatCount === 'number' && rule.repeatCount > 0
          ? Math.min(999999, Math.floor(rule.repeatCount))
          : null,
      repeatUntil: typeof rule.repeatUntil === 'string' ? rule.repeatUntil : null
    })
  }
  return out.length > 0 ? out : createDefaultReminderRules()
}

/** 'HH:MM' 之类的时间文本，坏值退回默认 */
function normalizeTimeText(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback
  const m = raw.match(/^(\d{1,2}):(\d{2})$/)
  if (!m) return fallback
  const h = Number(m[1])
  const mi = Number(m[2])
  if (h > 23 || mi > 59) return fallback
  return `${String(h).padStart(2, '0')}:${m[2]}`
}

function normalizeReminderSettings(raw: unknown): ReminderSettings {
  const def = createDefaultReminderSettings()
  if (!raw || typeof raw !== 'object') return def
  const s = raw as Partial<ReminderSettings>
  const bool = (v: unknown, d: boolean): boolean => (typeof v === 'boolean' ? v : d)
  return {
    enabled: bool(s.enabled, def.enabled),
    sound: bool(s.sound, def.sound),
    paused: bool(s.paused, def.paused),
    dndEnabled: bool(s.dndEnabled, def.dndEnabled),
    dndStart: normalizeTimeText(s.dndStart, def.dndStart),
    dndEnd: normalizeTimeText(s.dndEnd, def.dndEnd),
    summaryEnabled: bool(s.summaryEnabled, def.summaryEnabled),
    summaryTime: normalizeTimeText(s.summaryTime, def.summaryTime),
    summaryLast: typeof s.summaryLast === 'string' ? s.summaryLast : null,
    showPet: bool(s.showPet, def.showPet)
  }
}

/**
 * 把磁盘上读到的任意内容规整成合法配置。
 * 缺字段就补默认值，多出来的字段丢掉——这样旧版本配置文件也能直接用。
 */
function normalize(raw: unknown): AppConfig {
  const def = createDefaultConfig()
  if (!raw || typeof raw !== 'object') return def
  const r = raw as Partial<AppConfig>

  const columnMapping = { ...def.columnMapping }
  if (r.columnMapping && typeof r.columnMapping === 'object') {
    for (const role of COLUMN_ROLES) {
      const v = (r.columnMapping as Record<string, unknown>)[role.key]
      if (typeof v === 'string' && v.trim()) columnMapping[role.key] = v
    }
  }

  const schemes = Array.isArray(r.scope?.schemes)
    ? r.scope.schemes
        .filter((s): s is NonNullable<typeof s> => !!s && typeof s.id === 'string')
        .map((s) => ({
          id: s.id,
          name: typeof s.name === 'string' && s.name ? s.name : '未命名方案',
          responsibleDepts: Array.isArray(s.responsibleDepts)
            ? s.responsibleDepts.filter((x): x is string => typeof x === 'string')
            : [],
          rectifyDepts: Array.isArray(s.rectifyDepts)
            ? s.rectifyDepts.filter((x): x is string => typeof x === 'string')
            : []
        }))
    : []

  // 启用的方案必须真实存在，否则视为未启用
  const activeId = schemes.some((s) => s.id === r.scope?.activeId) ? r.scope!.activeId! : null

  // 新增到「我负责的范围」里的部门（如 2026-12-22 加的「部门H」）：
  // 老配置里没有，这里给预置方案补上。只补新加的这几个，用户自己加的 / 别的方案不动。
  for (const s of schemes) {
    if (s.id !== SEED_SCHEME_ID && s.name !== SEED_SCHEME_NAME) continue
    for (const d of ADDED_RECTIFY_DEPTS) {
      if (!s.rectifyDepts.includes(d)) s.rectifyDepts.push(d)
    }
  }

  const postAssignments = Array.isArray(r.postAssignments)
    ? r.postAssignments
        .filter((p): p is NonNullable<typeof p> => !!p && typeof p.dutyPost === 'string')
        .map((p) => ({
          dutyPost: p.dutyPost,
          rectifyDept: typeof p.rectifyDept === 'string' ? p.rectifyDept : '',
          rectifier: typeof p.rectifier === 'string' ? p.rectifier : ''
        }))
    : []

  // 新部门对应的岗位对应关系也补上（后勤管理 → 部门H → 人员55），统计第 3 页要用
  for (const p of createSeedPostAssignments()) {
    if (!ADDED_RECTIFY_DEPTS.includes(p.rectifyDept)) continue
    if (!postAssignments.some((x) => x.rectifyDept === p.rectifyDept && x.dutyPost === p.dutyPost)) {
      postAssignments.push(p)
    }
  }

  // 显示名对照表：两边都得有值才有意义，空串等于没配
  const deptDisplayNames = Array.isArray(r.deptDisplayNames)
    ? r.deptDisplayNames
        .filter((a): a is NonNullable<typeof a> => !!a && typeof a.from === 'string')
        .map((a) => ({
          from: a.from.trim(),
          to: typeof a.to === 'string' ? a.to.trim() : ''
        }))
        .filter((a) => a.from && a.to)
    : []

  return {
    configVersion: def.configVersion,
    columnMapping,
    lastSeenColumns: normalizeStringList(r.lastSeenColumns),
    scope: { activeId, schemes },
    postAssignments,
    deptDisplayNames,
    filterRules: normalizeFilterRules(r.filterRules),
    openStatuses: Array.isArray(r.openStatuses)
      ? Array.from(
          new Set(
            r.openStatuses
              .filter((x): x is string => typeof x === 'string')
              .map((x) => x.trim())
              .filter(Boolean)
          )
        )
      : [...OPEN_PROBLEM_STATUSES],
    savedFilters: normalizeSavedFilters(r.savedFilters),
    nameTemplate: typeof r.nameTemplate === 'string' ? r.nameTemplate : '',
    lastExportDir: typeof r.lastExportDir === 'string' ? r.lastExportDir : null,
    lastImport: normalizeLastImport(r.lastImport),
    reminderRules: normalizeReminderRules(r.reminderRules),
    reminderSettings: normalizeReminderSettings(r.reminderSettings),
    behavior: { closeAction: r.behavior?.closeAction === 'quit' ? 'quit' : 'tray' },
    autoImport: normalizeAutoImport(r.autoImport),
    lastFilterExport: normalizeLastFilterExport(r.lastFilterExport),
    lastScopeLedger: normalizeLastFilterExport(r.lastScopeLedger),
    lastPptTemplate: typeof r.lastPptTemplate === 'string' ? r.lastPptTemplate : null,
    lastPptKeyFile: typeof r.lastPptKeyFile === 'string' ? r.lastPptKeyFile : null,
    lastSupervisionFile: typeof r.lastSupervisionFile === 'string' ? r.lastSupervisionFile : null,
    lastSupervisionTemplate:
      typeof r.lastSupervisionTemplate === 'string' ? r.lastSupervisionTemplate : null,
    onboardingDone: r.onboardingDone === true
  }
}


function normalizeLastFilterExport(raw: unknown): LastFilterExport | null {
  if (!raw || typeof raw !== 'object') return null
  const e = raw as Partial<LastFilterExport>
  if (typeof e.path !== 'string' || !e.path) return null
  return {
    path: e.path,
    at: typeof e.at === 'string' ? e.at : new Date().toISOString(),
    ruleName: typeof e.ruleName === 'string' ? e.ruleName : '',
    rows: typeof e.rows === 'number' ? e.rows : 0
  }
}

function normalizeAutoImport(raw: unknown): AutoImportConfig {
  const def = createDefaultAutoImport()
  if (!raw || typeof raw !== 'object') return def
  const a = raw as Partial<AutoImportConfig>
  const str = (v: unknown, d: string): string => (typeof v === 'string' ? v : d)
  return {
    enabled: typeof a.enabled === 'boolean' ? a.enabled : def.enabled,
    folder: str(a.folder, def.folder),
    nameFilter: str(a.nameFilter, def.nameFilter),
    lastLoadedPath: typeof a.lastLoadedPath === 'string' ? a.lastLoadedPath : null,
    lastLoadedAt: typeof a.lastLoadedAt === 'string' ? a.lastLoadedAt : null
  }
}

/** 上次读/写之后，我们认可的磁盘内容。用来发现"被外部改过"。 */
let lastKnownText: string | null = null

/**
 * 读配置。
 *
 * 每次调用都会看一眼文件的修改时间，被外部改过就重新读盘——
 * 不能只在启动时读一次并一直用缓存：脚本改了配置文件、或者程序开了很久，
 * 窗口里就会一直显示旧数据，看起来就像"我的设置丢了"。
 *
 * @param force 无视修改时间，强制重读
 */
export async function loadConfig(force = false): Promise<AppConfig> {
  const mtime = await fileMtime()

  if (!force && cached && mtime === cachedMtime) return cached

  const target = configPath()

  // 先 stat 一次：如果 stat 说的字节数和后面实际读到的对不上，
  // 那问题就在文件系统层面（重定向、同步盘、杀软拦截），不在程序里。
  try {
    const st = await fs.stat(target)
    console.log(
      `[配置] 文件系统汇报：${st.size} 字节，修改时间 ${st.mtime.toLocaleString('zh-CN')}`
    )
  } catch (e) {
    console.error(`[配置] stat 失败：${(e as Error).message}`)
  }

  try {
    const text = await fs.readFile(target, 'utf-8')
    console.log(`[配置] 实际读入：${Buffer.byteLength(text, 'utf-8')} 字节`)

    // 把读到的原始内容留一份副本，但只在内容真的变了时才写。
    // "配置怎么变了"这类问题光看解析完的结果查不出来，必须看到程序当时读到的字节；
    // 每次启动都写一遍则纯属浪费。
    if (text !== lastKnownText) {
      const dumpPath = `${target}.读到的副本.json`
      try {
        await fs.writeFile(dumpPath, text, 'utf-8')
        console.log(`[配置] 内容有变化，已把读到的原文另存到：${dumpPath}`)
      } catch (e) {
        // 之前这里是静默忽略的——结果"没写出来"和"写失败了"看起来一模一样。
        console.error(`[配置] 副本写入失败：${(e as Error).message}`)
      }
    }

    lastKnownText = text
    cachedMtime = mtime
    revision += 1
    cached = normalize(JSON.parse(text))
  } catch (e) {
    console.error(`[配置] 读取或解析失败：${(e as Error).message}`)
    // 读失败时：已经有缓存就继续用它，**不要**退回默认值——
    // 否则一次临时的读盘失败就会让用户看到一堆空配置，
    // 更糟的是下一次保存会把默认值写回文件，把真实配置冲掉。
    if (!cached) {
      cached = createDefaultConfig()
      revision += 1
    }
  }
  return cached
}

/** 配置内容变过几次。界面用它判断要不要刷新。 */
export function getConfigRevision(): number {
  return revision
}

export async function saveConfig(next: AppConfig): Promise<AppConfig> {
  const clean = normalize(next)
  cached = clean
  revision += 1
  const target = configPath()
  const text = JSON.stringify(clean, null, 2)

  writeChain = writeChain.then(async () => {
    await fs.mkdir(app.getPath('userData'), { recursive: true })

    // 每次写入都记一笔：写的时候内存里到底是什么。
    // "我的设置怎么没了"这类问题，必须能看到是哪一次写入把它带走的。
    console.log(
      `[配置] 写入：方案 ${clean.scope.schemes.length} 套` +
        `（${clean.scope.schemes.map((s) => s.name).join('、') || '无'}）、` +
        `岗位对应关系 ${clean.postAssignments.length} 条`
    )

    // 写之前先看盘上的内容还是不是我们上次看到的那份。
    // 不是的话说明被外部改过（脚本写入了新数据、或者别的窗口改过），
    // 那就先备份再覆盖——宁可多留一个文件，也不能把别人的改动悄悄抹掉。
    const onDisk = await fs.readFile(target, 'utf-8').catch(() => null)
    if (onDisk !== null && lastKnownText !== null && onDisk !== lastKnownText) {
      const backup = `${target}.覆盖前备份-${Date.now()}.json`
      await fs.writeFile(backup, onDisk, 'utf-8')
      console.warn(`[配置] 磁盘上的配置被外部改过，已备份原内容到：${backup}`)
    }

    const tmp = `${target}.tmp`
    await fs.writeFile(tmp, text, 'utf-8')
    // 先写临时文件再改名，避免写到一半断电留下半个坏文件
    await fs.rename(tmp, target)
    lastKnownText = text
    // 记下自己写出去的修改时间，免得刚写完就被当成"外部改动"再读一遍
    cachedMtime = await fileMtime()
  })
  await writeChain
  return clean
}

/** 配置文件所在路径，设置中心里展示给用户 */
export function getConfigPath(): string {
  return configPath()
}

/**
 * 同步拿当前配置。启动时已经 loadConfig 过，之后缓存一直有效。
 * 给筛选引擎这类需要随时读映射和范围的地方用，免得层层传参。
 */
export function getCachedConfig(): AppConfig {
  return cached ?? createDefaultConfig()
}

/** 只改一部分配置（筛选会话要记「上次导入」这类记忆时用） */
export async function patchConfig(patch: Partial<AppConfig>): Promise<AppConfig> {
  const cur = await loadConfig()
  return saveConfig({ ...cur, ...patch })
}

/**
 * 把编在程序里的预置数据补回来。
 *
 * 为什么需要这个：配置文件里的内容有可能被外部改坏或覆盖
 * （实测遇到过文件被写回旧版本的情况）。预置数据编在程序里，
 * 不管配置文件变成什么样，点一下就能恢复，不用重装也不用找人。
 *
 * 是**补齐**不是重置：已经存在的项保留用户改过的值。
 */
export async function restorePresets(): Promise<AppConfig> {
  const cur = await loadConfig()

  const schemes = cur.scope.schemes.map((s) => ({
    ...s,
    rectifyDepts: [...(s.rectifyDepts ?? [])],
    responsibleDepts: [...(s.responsibleDepts ?? [])]
  }))

  let scheme = schemes.find((s) => s.id === SEED_SCHEME_ID)
  if (!scheme) scheme = schemes.find((s) => s.name === SEED_SCHEME_NAME)
  if (!scheme) {
    scheme = createSeedScheme()
    schemes.push(scheme)
  } else {
    for (const d of SEED_RECTIFY_DEPTS) {
      if (!scheme.rectifyDepts.includes(d)) scheme.rectifyDepts.push(d)
    }
  }

  // 只补当前范围内的部门——范围外的记录本来就进不来
  const inScope = new Set(scheme.rectifyDepts)
  const keyOf = (p: { rectifyDept: string; dutyPost: string }): string =>
    `${p.rectifyDept} ${p.dutyPost}`
  const have = new Set(cur.postAssignments.map(keyOf))
  const postAssignments = [...cur.postAssignments]
  for (const p of createSeedPostAssignments()) {
    if (!inScope.has(p.rectifyDept)) continue
    if (have.has(keyOf(p))) continue
    postAssignments.push(p)
    have.add(keyOf(p))
  }

  // 显示名对照表同样只补缺的：用户自己改过的叫法保留
  const haveAlias = new Set(cur.deptDisplayNames.map((a) => a.from))
  const deptDisplayNames = [...cur.deptDisplayNames]
  for (const a of createSeedDeptDisplayNames()) {
    if (haveAlias.has(a.from)) continue
    deptDisplayNames.push(a)
    haveAlias.add(a.from)
  }

  return saveConfig({
    ...cur,
    scope: { activeId: scheme.id, schemes },
    postAssignments,
    deptDisplayNames
  })
}
