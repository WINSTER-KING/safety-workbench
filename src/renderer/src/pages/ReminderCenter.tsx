import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  Advance,
  ReminderOverview,
  ReminderRow,
  ReminderRule
} from '@shared/reminder'
import {
  ADVANCE_PRESETS,
  REPEAT_KINDS,
  advanceKey,
  describeAdvance,
  describeRepeat
} from '@shared/reminder'
import type { Condition, ScopeField } from '@shared/filter'
import { describeRule, roleRef, rawRef } from '@shared/filter'
import { COLUMN_ROLES, type ColumnRole } from '@shared/types'
import type { TableColumn } from '../components/DataTable'
import DataTable from '../components/DataTable'
import ConditionEditor, { type ColumnOption } from '../components/ConditionEditor'
import PageHead from '../components/PageHead'
import ReminderCalendar from '../components/ReminderCalendar'
import { useConfig } from '../store/config'
import './ReminderCenter.css'

type Tab = 'list' | 'calendar' | 'rules' | 'settings'

const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'list', label: '提醒清单', hint: '哪些隐患会提醒、什么时候提醒' },
  { key: 'calendar', label: '日历', hint: '按整改期限看整月' },
  { key: 'rules', label: '提醒规则', hint: '提醒哪些、提前多久' },
  { key: 'settings', label: '提醒设置', hint: '免打扰、每日汇总、提示音' }
]

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

/**
 * 整改期限的显示。**按 UTC 取**——它在数据里是"日历日期"（ExcelJS 读出来是 UTC 午夜），
 * 不是某个时间点。用本地 getter 在 GMT+8 上看着一样，换个时区就整体差一天；
 * 项目从一开始就定了走 UTC（见 shared/values.ts 的说明）。
 *
 * 参数两种类型都要吃：类型上写的是 string，但经 IPC 过来实际是 Date。
 */
function dateText(v: string | Date | null): string {
  if (!v) return '—'
  const d = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(d.getTime())) return '—'
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

function dateTimeText(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  const p = (n: number): string => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}

function dueLabel(days: number): string {
  if (days === 0) return '今天到期'
  if (days > 0) return `还有 ${days} 天`
  return `已逾期 ${-days} 天`
}

export default function ReminderCenter(): ReactNode {
  const { config, ready, update } = useConfig()
  const [tab, setTab] = useState<Tab>('list')
  const [rows, setRows] = useState<ReminderRow[]>([])
  const [overview, setOverview] = useState<ReminderOverview | null>(null)
  const [busy, setBusy] = useState(false)
  const [toast, setToast] = useState('')
  /** 提醒的基础数据来自模块一导出的那个文件 */
  const [src, setSrc] = useState<{
    path: string | null
    fileName: string
    exists: boolean
    rows: number
    exportedAt: string | null
    ruleName: string
    error?: string
  } | null>(null)

  const reload = useCallback(async (): Promise<void> => {
    const [r, o, src] = await Promise.all([
      window.api.reminder.rows(),
      window.api.reminder.overview(),
      window.api.source.info()
    ])
    setRows(r)
    setOverview(o)
    setSrc(src)
  }, [])

  useEffect(() => {
    if (!ready) return
    void reload()
  }, [ready, reload])

  // 主进程自动载入了新导出的隐患清单 → 清单要跟着刷新
  useEffect(() => {
    return window.api.data.onChanged((reason) => {
      void reload()
      setToast(reason)
      setTimeout(() => setToast(''), 6000)
    })
  }, [reload])

  // 兜底轮询：数据变了但没收到通知时也能跟上
  useEffect(() => {
    const t = setInterval(() => void reload(), 20000)
    return () => clearInterval(t)
  }, [reload])

  const missedRows = useMemo(() => rows.filter((r) => r.missed.length > 0), [rows])

  // ---------------------------------------------------------------- 操作

  const ack = async (key: string, advance: string): Promise<void> => {
    await window.api.reminder.ackMissed(key, advance)
    await reload()
  }

  const ackAll = async (): Promise<void> => {
    await window.api.reminder.ackAllMissed()
    await reload()
    setToast('已确认全部漏掉的提醒')
    setTimeout(() => setToast(''), 2500)
  }

  const setHandled = async (key: string, handled: boolean): Promise<void> => {
    setBusy(true)
    try {
      await window.api.reminder.setHandled(key, handled)
      await reload()
    } finally {
      setBusy(false)
    }
  }

  const togglePaused = async (): Promise<void> => {
    setBusy(true)
    try {
      await window.api.reminder.setPaused(!config.reminderSettings.paused)
      const c = await window.api.config.get()
      update(() => c)
      await reload()
    } finally {
      setBusy(false)
    }
  }

  const test = async (): Promise<void> => {
    await window.api.reminder.test()
  }

  const summaryNow = async (): Promise<void> => {
    await window.api.reminder.summaryNow()
  }

  /** 提醒相关的设置改完都要重建排期，否则改了不生效 */
  const settingsChanged = useCallback((): void => {
    void window.api.reminder.settingsChanged()
  }, [])

  const patchSettings = (patch: Partial<typeof config.reminderSettings>): void => {
    update((prev) => ({
      ...prev,
      reminderSettings: { ...prev.reminderSettings, ...patch }
    }))
    settingsChanged()
  }

  const patchRules = (rules: ReminderRule[]): void => {
    update((prev) => ({ ...prev, reminderRules: rules }))
    settingsChanged()
  }

  // ---------------------------------------------------------------- 表格列

  const columns = useMemo<TableColumn<ReminderRow>[]>(
    () => [
      {
        key: 'state',
        title: '状态',
        width: 96,
        sortable: false,
        render: (r) => {
          if (r.missed.length > 0) return <span className="tag tag-danger">漏掉了</span>
          if (r.handled) return <span className="tag tag-neutral">已处理</span>
          if (r.daysLeft < 0) return <span className="tag tag-warn">已逾期</span>
          if (r.daysLeft === 0) return <span className="tag tag-warn">今天到期</span>
          return <span className="tag tag-accent">待提醒</span>
        }
      },
      {
        key: 'title',
        title: '隐患描述',
        width: 320,
        sortValue: (r) => r.title
      },
      {
        key: 'anchor',
        title: '整改期限',
        width: 112,
        sortValue: (r) => r.anchor,
        render: (r) => dateText(r.anchor)
      },
      {
        key: 'daysLeft',
        title: '剩余',
        width: 96,
        align: 'right',
        sortValue: (r) => r.daysLeft,
        render: (r) => (
          <span className={r.daysLeft < 0 ? 'rc-overdue' : undefined}>{dueLabel(r.daysLeft)}</span>
        )
      },
      {
        key: 'next',
        title: '下次提醒',
        width: 156,
        sortValue: (r) => r.nextFireAt ?? '',
        render: (r) =>
          r.handled ? (
            <span className="rc-dim">—</span>
          ) : r.nextFireAt ? (
            <span>
              {dateTimeText(r.nextFireAt)}
              <span className="rc-dim">（{r.nextAdvanceLabel}）</span>
            </span>
          ) : (
            <span className="rc-dim">无后续提醒</span>
          )
      },
      {
        key: 'dept',
        title: '整改部门',
        width: 130,
        sortValue: (r) => r.extra.find((e) => e.label === '整改部门')?.value ?? '',
        render: (r) => r.extra.find((e) => e.label === '整改部门')?.value ?? '—'
      },
      {
        key: 'note',
        title: '整改人',
        width: 110,
        sortValue: (r) => r.note
      },
      {
        key: 'ops',
        title: '操作',
        width: 150,
        sortable: false,
        render: (r) => (
          <span className="rc-ops">
            <button
              type="button"
              className="btn btn-default btn-sm"
              disabled={busy}
              onClick={() => void setHandled(r.key, !r.handled)}
            >
              {r.handled ? '恢复提醒' : '不再提醒'}
            </button>
          </span>
        )
      }
    ],
    [busy]
  )

  if (!ready) {
    return (
      <div className="page p5">
        <PageHead title="提醒中心" />
        <div className="empty-state">正在读取配置…</div>
      </div>
    )
  }

  const st = config.reminderSettings

  return (
    // rc-p5：女神异闻录5 风格试做，样式全部收在 ReminderCenter.css 的 .page.rc-p5 里。
    // 想退回原样式只要去掉这个类，其他页面完全不受影响。
    <div className="page p5">
      <PageHead
        title="提醒中心"
        desc="按整改期限提前提醒。程序在后台持续运行，到点会弹出右下角的提醒窗口。"
        actions={
          <>
            <button type="button" className="btn btn-default" onClick={() => void test()}>
              立即测试提醒
            </button>
            <button type="button" className="btn btn-default" onClick={() => void summaryNow()}>
              今日汇总
            </button>
            <button
              type="button"
              className={st.paused ? 'btn btn-primary' : 'btn btn-default'}
              disabled={busy}
              onClick={() => void togglePaused()}
            >
              {st.paused ? '恢复提醒' : '暂停提醒'}
            </button>
          </>
        }
      />

      <div className="rc-status">
        <span className={st.enabled ? 'tag tag-success' : 'tag tag-neutral'}>
          {st.enabled ? '提醒已开启' : '提醒已关闭'}
        </span>
        {st.paused ? <span className="tag tag-warn">已暂停</span> : null}
        {overview?.inDnd ? <span className="tag tag-neutral">免打扰时段内</span> : null}
        {toast ? <span className="rc-toast">{toast}</span> : null}
      </div>

      {/* 提醒基于哪份数据，必须写在明面上——不然用户没法判断提醒全不全 */}
      <div className="rc-source">
        <span className="rc-source-label">提醒的数据来自：</span>
        {src?.exists ? (
          <>
            <span className="tag tag-accent">✓ {src.fileName}</span>
            <span className="rc-dim">
              {src.rows} 条
              {src.exportedAt
                ? `　导出于 ${new Date(src.exportedAt).toLocaleString('zh-CN')}`
                : ''}
              {src.ruleName ? `　筛选规则：${src.ruleName}` : ''}
            </span>
          </>
        ) : (
          <span className="tag tag-danger">
            ✗ {src?.path ? '找不到模块一导出的文件' : '还没有模块一导出的文件'}
          </span>
        )}
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.key}
            type="button"
            className={`tab${tab === t.key ? ' is-active' : ''}`}
            onClick={() => setTab(t.key)}
          >
            <span className="tab-label">{t.label}</span>
            <span className="tab-hint">{t.hint}</span>
          </button>
        ))}
      </div>

      {!src?.exists ? (
        <div className="empty-state">
          <span className="empty-title">还没有可提醒的数据</span>
          <span className="empty-hint">
            提醒是从「隐患筛选」<strong>导出的那个文件</strong>里取整改期限来算的。
            请先去「隐患筛选」跑一次筛选、点「选择位置并导出」，再回到这里。
          </span>
        </div>
      ) : null}

      {tab === 'list' && src?.exists && overview ? (
        <div className="rc-panel">
          <div className="rc-overview">
            <Stat label="待提醒隐患" value={overview.total} />
            <Stat
              label="漏掉的（待确认）"
              value={overview.missedCount}
              danger={overview.missedCount > 0}
            />
            <Stat label="今天到期" value={overview.dueToday} />
            <Stat label="已逾期" value={overview.overdue} />
          </div>

          {missedRows.length > 0 ? (
            <div className="rc-missed">
              <div className="rc-missed-head">
                <span className="rc-missed-title">
                  有 {missedRows.length} 条提醒错过了没弹出来
                </span>
                <span className="hf-hint">
                  程序没运行（关机、休眠）期间到点的提醒不会补弹——
                  那样一开机就会弹几百个窗口。它们记在这里，确认过就不再高亮。
                </span>
                <button type="button" className="btn btn-default btn-sm" onClick={() => void ackAll()}>
                  全部确认
                </button>
              </div>
              <ul className="rc-missed-list">
                {missedRows.slice(0, 20).map((r) => (
                  <li key={r.key} className="rc-missed-item">
                    <div className="rc-missed-line">
                      <span className="rc-missed-title-text">{r.title}</span>
                      <span className="rc-missed-meta">整改期限 {dateText(r.anchor)}</span>
                    </div>
                    <div className="rc-missed-line">
                      <span className="rc-dim">
                        漏掉：
                        {r.missed
                          .map((m) => `${m.advanceLabel}（本该 ${dateTimeText(m.fireAt)}）`)
                          .join('、')}
                      </span>
                      {r.missed.map((m) => (
                        <button
                          key={m.advance + m.fireAt}
                          type="button"
                          className="btn btn-default btn-sm"
                          title={`确认「${m.advanceLabel}」这条已看过`}
                          onClick={() => void ack(r.key, m.advance)}
                        >
                          我知道了
                        </button>
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
              {missedRows.length > 20 ? (
                <div className="rc-dim">…… 另有 {missedRows.length - 20} 条，见下方清单</div>
              ) : null}
            </div>
          ) : null}

          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r.key}
            pageSize={100}
            emptyText="没有需要提醒的隐患"
            rowClassName={(r) => (r.missed.length > 0 ? 'rc-row-missed' : undefined)}
          />
        </div>
      ) : null}

      {tab === 'calendar' ? (
        rows && rows.length > 0 ? (
          <ReminderCalendar rows={rows} />
        ) : (
          <div className="empty-state">
            <span className="empty-title">还没有可排进日历的数据</span>
            <span className="empty-hint">先去「隐患筛选」导出一份，再回到这里。</span>
          </div>
        )
      ) : null}

      {tab === 'rules' ? (
        <RulesTab config={config} patchRules={patchRules} />
      ) : null}

      {tab === 'settings' ? (
        <SettingsTab settings={st} patch={patchSettings} />
      ) : null}
    </div>
  )
}

function Stat({
  label,
  value,
  danger
}: {
  label: string
  value: number
  danger?: boolean
}): ReactNode {
  return (
    <div className={`rc-stat${danger ? ' is-danger' : ''}`}>
      <div className="rc-stat-value">{value}</div>
      <div className="rc-stat-label">{label}</div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 提醒规则
// ---------------------------------------------------------------------------

interface RulesProps {
  config: ReturnType<typeof useConfig>['config']
  patchRules: (rules: ReminderRule[]) => void
}

function RulesTab({ config, patchRules }: RulesProps): ReactNode {
  const [editingId, setEditingId] = useState<string | null>(null)

  const options = useMemo<ColumnOption[]>(() => {
    const out: ColumnOption[] = []
    const used = new Set<string>()
    for (const role of COLUMN_ROLES) {
      const h = config.columnMapping[role.key]
      if (!h) continue
      used.add(h)
      out.push({
        ref: roleRef(role.key),
        label: role.label === h ? h : `${role.label}（${h}）`,
        header: h
      })
    }
    return out.length > 0 ? out : [{ ref: rawRef('序号'), label: '序号', header: '序号' }]
  }, [config.columnMapping])

  const isScopeEmpty = useCallback(
    (field: ScopeField): boolean => {
      const scheme = config.scope.schemes.find((s) => s.id === config.scope.activeId)
      if (!scheme) return true
      return (scheme[field] ?? []).length === 0
    },
    [config.scope]
  )

  const loadValues = useCallback(
    (header: string): Promise<string[]> => window.api.filter.distinct(header),
    []
  )

  const patchRule = (id: string, patch: Partial<ReminderRule>): void => {
    patchRules(config.reminderRules.map((r) => (r.id === id ? { ...r, ...patch } : r)))
  }

  const addRule = (): void => {
    const rule: ReminderRule = {
      id: newId('remrule'),
      name: `新提醒规则 ${config.reminderRules.length + 1}`,
      enabled: true,
      combinator: 'and',
      conditions: [],
      advances: [{ month: 0, day: 7, hour: 0, minute: 0 }],
      repeat: 'none',
      repeatCount: null,
      repeatUntil: null
    }
    patchRules([...config.reminderRules, rule])
    setEditingId(rule.id)
  }

  const toggleAdvance = (rule: ReminderRule, a: Advance): void => {
    const k = advanceKey(a)
    const has = rule.advances.some((x) => advanceKey(x) === k)
    const next = has
      ? rule.advances.filter((x) => advanceKey(x) !== k)
      : [...rule.advances, a]
    // 至少留一个，否则这条规则永远不会触发
    patchRule(rule.id, { advances: next.length > 0 ? next : rule.advances })
  }

  return (
    <div className="rc-panel">
      <div className="hf-hint">
        提醒哪些隐患、提前多久提醒，都在这里配。「提前量」可以多选——勾几个，
        同一条隐患就提醒几次。
      </div>

      <div className="rc-toolbar">
        <button type="button" className="btn btn-primary" onClick={addRule}>
          新建规则
        </button>
      </div>

      {config.reminderRules.map((rule) => {
        const editing = editingId === rule.id
        return (
          <div key={rule.id} className={`rc-rule${rule.enabled ? '' : ' is-off'}`}>
            <div className="rc-rule-head">
              <label className="rc-rule-enable">
                <input
                  type="checkbox"
                  checked={rule.enabled}
                  onChange={(e) => patchRule(rule.id, { enabled: e.target.checked })}
                />
                启用
              </label>

              <input
                className="input rc-rule-name"
                value={rule.name}
                onChange={(e) => patchRule(rule.id, { name: e.target.value })}
              />

              <button
                type="button"
                className="btn btn-default btn-sm"
                onClick={() => setEditingId(editing ? null : rule.id)}
              >
                {editing ? '收起条件' : '编辑条件'}
              </button>
              <button
                type="button"
                className="btn btn-default btn-sm"
                onClick={() => patchRules(config.reminderRules.filter((r) => r.id !== rule.id))}
              >
                删除
              </button>
            </div>

            {rule.note ? <div className="rc-dim">{rule.note}</div> : null}

            <div className="rc-rule-line">
              <span className="rc-rule-label">提醒哪些：</span>
              <span className="rc-rule-value">
                {describeRule(rule, (ref) => {
                  if (ref.startsWith('role:')) {
                    const role = ref.slice(5) as ColumnRole
                    return config.columnMapping[role] ?? ref.slice(5)
                  }
                  if (ref.startsWith('raw:')) return ref.slice(4)
                  return ref
                })}
              </span>
            </div>

            <div className="rc-rule-line">
              <span className="rc-rule-label">提前多久提醒：</span>
              <div className="rc-advances">
                {ADVANCE_PRESETS.map((p) => {
                  const on = rule.advances.some((x) => advanceKey(x) === advanceKey(p.advance))
                  return (
                    <label key={p.label} className={`rc-adv${on ? ' is-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => toggleAdvance(rule, p.advance)}
                      />
                      {p.label}
                    </label>
                  )
                })}
              </div>
            </div>

            <div className="rc-rule-line">
              <span className="rc-rule-label">当前设置：</span>
              <span className="rc-rule-value">{rule.advances.map(describeAdvance).join('、')}</span>
            </div>

            <div className="rc-rule-line">
              <span className="rc-rule-label">到期后重复：</span>
              <select
                className="select rc-repeat"
                value={rule.repeat}
                onChange={(e) =>
                  patchRule(rule.id, { repeat: e.target.value as ReminderRule['repeat'] })
                }
              >
                {REPEAT_KINDS.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
              <span className="rc-dim">
                {rule.repeat === 'none'
                  ? '隐患的整改期限一般是一次性的，保持"不重复"就行'
                  : `到期之后继续每${describeRepeat(rule.repeat).replace('每', '')}提醒一次`}
              </span>
            </div>

            {editing ? (
              <div className="rc-rule-conds">
                <div className="hf-hint">
                  不设条件就是所有隐患都提醒。设了条件，只有满足的才提醒。
                </div>
                {rule.conditions.map((c, i) => (
                  <ConditionEditor
                    key={c.id}
                    condition={c}
                    options={options}
                    canRemove
                    loadValues={loadValues}
                    isScopeEmpty={isScopeEmpty}
                    onChange={(next) =>
                      patchRule(rule.id, {
                        conditions: rule.conditions.map((x, j) => (j === i ? next : x))
                      })
                    }
                    onRemove={() =>
                      patchRule(rule.id, {
                        conditions: rule.conditions.filter((_, j) => j !== i)
                      })
                    }
                  />
                ))}
                <div className="rc-toolbar">
                  <button
                    type="button"
                    className="btn btn-default btn-sm"
                    onClick={() =>
                      patchRule(rule.id, {
                        conditions: [
                          ...rule.conditions,
                          {
                            id: newId('cond'),
                            kind: 'inScope' as const,
                            column: roleRef('rectifyDept'),
                            scopeField: 'rectifyDepts' as const
                          } satisfies Condition
                        ]
                      })
                    }
                  >
                    加一个条件
                  </button>
                  {rule.conditions.length > 1 ? (
                    <select
                      className="select rc-combinator"
                      value={rule.combinator}
                      onChange={(e) =>
                        patchRule(rule.id, { combinator: e.target.value as 'and' | 'or' })
                      }
                    >
                      <option value="and">全部满足（且）</option>
                      <option value="or">满足任意一个（或）</option>
                    </select>
                  ) : null}
                </div>
              </div>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 提醒设置
// ---------------------------------------------------------------------------

interface SettingsProps {
  settings: ReturnType<typeof useConfig>['config']['reminderSettings']
  patch: (patch: Partial<ReturnType<typeof useConfig>['config']['reminderSettings']>) => void
}

function SettingsTab({ settings, patch }: SettingsProps): ReactNode {
  return (
    <div className="rc-panel">
      <div className="rc-card">
        <div className="rc-card-title">总开关</div>
        <Check
          label="启用提醒"
          hint="关掉之后不会再弹窗，但清单还在"
          checked={settings.enabled}
          onChange={(v) => patch({ enabled: v })}
        />
        <Check
          label="弹出提醒时播放提示音"
          checked={settings.sound}
          onChange={(v) => patch({ sound: v })}
        />
      </div>

      <div className="rc-card">
        <div className="rc-card-title">免打扰时段</div>
        <div className="hf-hint">
          这段时间内到点的提醒**不弹窗**，但会记下来，时段结束后合并成一条补发。
          开始时间晚于结束时间表示跨午夜（比如 18:00 到次日 08:30）。
        </div>
        <Check
          label="启用免打扰"
          checked={settings.dndEnabled}
          onChange={(v) => patch({ dndEnabled: v })}
        />
        <div className="rc-times">
          <label className="rc-time">
            从
            <input
              className="input rc-time-input"
              type="time"
              value={settings.dndStart}
              disabled={!settings.dndEnabled}
              onChange={(e) => patch({ dndStart: e.target.value })}
            />
          </label>
          <label className="rc-time">
            到
            <input
              className="input rc-time-input"
              type="time"
              value={settings.dndEnd}
              disabled={!settings.dndEnabled}
              onChange={(e) => patch({ dndEnd: e.target.value })}
            />
          </label>
        </div>
      </div>

      <div className="rc-card">
        <div className="rc-card-title">每日汇总</div>
        <div className="hf-hint">
          每天到点弹一次「今天 N 条 · 未来 7 天 M 条」。同一天只弹一次，托盘菜单里也能手动调出来。
        </div>
        <Check
          label="启用每日汇总"
          checked={settings.summaryEnabled}
          onChange={(v) => patch({ summaryEnabled: v })}
        />
        <label className="rc-time">
          触发时间
          <input
            className="input rc-time-input"
            type="time"
            value={settings.summaryTime}
            disabled={!settings.summaryEnabled}
            onChange={(e) => patch({ summaryTime: e.target.value })}
          />
        </label>
      </div>
    </div>
  )
}

function Check({
  label,
  hint,
  checked,
  onChange
}: {
  label: string
  hint?: string
  checked: boolean
  onChange: (v: boolean) => void
}): ReactNode {
  return (
    <label className="rc-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="rc-check-label">{label}</span>
        {hint ? <span className="rc-dim">　{hint}</span> : null}
      </span>
    </label>
  )
}
