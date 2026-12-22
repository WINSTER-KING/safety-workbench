import { app } from 'electron'
import { promises as fs } from 'node:fs'
import { join } from 'node:path'
import type { MissedEntry, ReminderState, SnoozeEntry } from '../../shared/reminder'
import { createDefaultReminderState, advanceKey } from '../../shared/reminder'

/**
 * 提醒的运行期状态：弹过哪些、处理过哪些、有哪些排着稍后提醒。
 *
 * 单独存一个文件，**不放进 config.json**：
 * 这些数据会随使用不断增长（每条提醒弹一次就记一笔），
 * 混进配置文件会让它越来越臃肿，而且每次设置变更都要重写一遍。
 *
 * 这里不做"配置被外部改了就备份"那套——运行状态丢了顶多多弹一次提醒，
 * 不像配置丢了会让人以为设置没了。
 */

const FILE = 'reminder-state.json'
/** 去重记录保留天数。太久的清掉，文件不会无限长大。 */
const KEEP_DAYS = 120
/**
 * 错过记录最多留多少条。
 * 这些记录要等用户人工确认才删，所以必须有个上限兜底——
 * 否则长期没人管，文件会一直长。
 */
const MISSED_LIMIT = 500

let cached: ReminderState | null = null
let writeChain: Promise<void> = Promise.resolve()

function statePath(): string {
  return join(app.getPath('userData'), FILE)
}

function prune(state: ReminderState, now: Date): ReminderState {
  const cutoff = now.getTime() - KEEP_DAYS * 86400000
  return {
    handled: state.handled,
    fired: state.fired.filter((f) => {
      const t = Date.parse(f.at)
      return Number.isNaN(t) || t >= cutoff
    }),
    snoozed: state.snoozed.filter((s) => {
      // 已经过了一天还没弹的稍后提醒就丢掉，免得积压
      const t = Date.parse(s.fireAt)
      return Number.isNaN(t) || t >= cutoff
    }),
    // 错过记录不按时间清——它要等用户确认。只保留最近的若干条兜底。
    missed: state.missed.slice(-MISSED_LIMIT)
  }
}

export async function loadState(): Promise<ReminderState> {
  if (cached) return cached
  try {
    const text = await fs.readFile(statePath(), 'utf-8')
    const raw = JSON.parse(text) as Partial<ReminderState>
    const base = createDefaultReminderState()
    cached = prune(
      {
        handled: Array.isArray(raw.handled)
          ? raw.handled.filter((x): x is string => typeof x === 'string')
          : base.handled,
        fired: Array.isArray(raw.fired)
          ? raw.fired.filter(
              (f): f is ReminderState['fired'][number] =>
                !!f && typeof f.key === 'string' && typeof f.advance === 'string'
            )
          : base.fired,
        snoozed: Array.isArray(raw.snoozed)
          ? raw.snoozed.filter(
              (s): s is SnoozeEntry =>
                !!s && typeof s.key === 'string' && typeof s.fireAt === 'string'
            )
          : base.snoozed,
        missed: Array.isArray(raw.missed)
          ? raw.missed.filter(
              (m): m is MissedEntry =>
                !!m && typeof m.key === 'string' && typeof m.fireAt === 'string'
            )
          : base.missed
      },
      new Date()
    )
  } catch {
    cached = createDefaultReminderState()
  }
  return cached
}

async function persist(): Promise<void> {
  const snapshot = cached ?? createDefaultReminderState()
  writeChain = writeChain.then(async () => {
    const target = statePath()
    const tmp = `${target}.tmp`
    await fs.mkdir(app.getPath('userData'), { recursive: true })
    await fs.writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf-8')
    await fs.rename(tmp, target)
  })
  await writeChain
}

// ---------------------------------------------------------------------------
// 去重
// ---------------------------------------------------------------------------

/** 同一 (隐患, 提前量) 只弹一次 */
export function isFired(state: ReminderState, key: string, advance: string): boolean {
  return state.fired.some((f) => f.key === key && f.advance === advance)
}

export async function markFired(key: string, advance: string): Promise<void> {
  const state = await loadState()
  if (isFired(state, key, advance)) return
  state.fired.push({ key, advance, at: new Date().toISOString() })
  await persist()
}

// ---------------------------------------------------------------------------
// 已处理
// ---------------------------------------------------------------------------

export function isHandled(state: ReminderState, key: string): boolean {
  return state.handled.includes(key)
}

export async function markHandled(key: string, handled: boolean): Promise<void> {
  const state = await loadState()
  const has = state.handled.includes(key)
  if (handled && !has) state.handled.push(key)
  if (!handled && has) state.handled = state.handled.filter((k) => k !== key)
  // 处理掉之后，排着的稍后提醒也没意义了
  if (handled) state.snoozed = state.snoozed.filter((s) => s.key !== key)
  await persist()
}

// ---------------------------------------------------------------------------
// 稍后提醒
// ---------------------------------------------------------------------------

export async function addSnooze(entry: SnoozeEntry): Promise<void> {
  const state = await loadState()
  state.snoozed.push(entry)
  await persist()
}

/** 取走到点的稍后提醒，并立刻从队列里删掉（一次性） */
export async function takeDueSnoozes(now: Date, limit = 50): Promise<SnoozeEntry[]> {
  const state = await loadState()
  const due: SnoozeEntry[] = []
  const rest: SnoozeEntry[] = []
  for (const s of state.snoozed) {
    const t = Date.parse(s.fireAt)
    if (!Number.isNaN(t) && t <= now.getTime() && due.length < limit) due.push(s)
    else rest.push(s)
  }
  if (due.length > 0) {
    state.snoozed = rest
    await persist()
  }
  return due
}

export function snoozeKey(key: string, advance: string): string {
  return `${key}|${advance}`
}

// ---------------------------------------------------------------------------
// 错过的提醒
// ---------------------------------------------------------------------------

/**
 * 记一条错过的提醒。
 * 不补弹，但要在界面上高亮出来，等用户人工确认。
 */
export async function recordMissed(entry: MissedEntry): Promise<void> {
  const state = await loadState()
  if (state.missed.some((m) => m.key === entry.key && m.advance === entry.advance)) return
  state.missed.push(entry)
  if (state.missed.length > MISSED_LIMIT) state.missed = state.missed.slice(-MISSED_LIMIT)
  await persist()
}

export async function listMissed(): Promise<MissedEntry[]> {
  return (await loadState()).missed
}

/** 人工确认过，去掉高亮 */
export async function acknowledgeMissed(key: string, advance: string): Promise<void> {
  const state = await loadState()
  const before = state.missed.length
  state.missed = state.missed.filter((m) => !(m.key === key && m.advance === advance))
  if (state.missed.length !== before) await persist()
}

/** 一次确认全部 */
export async function acknowledgeAllMissed(): Promise<void> {
  const state = await loadState()
  if (state.missed.length === 0) return
  state.missed = []
  await persist()
}

export { advanceKey }

/** 测试和重置用 */
export async function clearState(): Promise<void> {
  cached = createDefaultReminderState()
  await persist()
}
