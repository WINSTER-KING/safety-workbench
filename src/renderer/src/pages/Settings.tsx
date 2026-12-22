import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AppConfig, ColumnRole, ScopeScheme } from '@shared/types'
import { COLUMN_ROLES, DEFAULT_COLUMN_MAPPING } from '@shared/types'
import { readableError } from '@shared/errors'
import { useConfig } from '../store/config'
import PageHead from '../components/PageHead'
import ChipsInput from '../components/ChipsInput'
import './Settings.css'

type Tab = 'scope' | 'columns' | 'posts' | 'names' | 'data'

const TABS: { key: Tab; label: string; hint: string }[] = [
  { key: 'scope', label: '我负责的范围', hint: '责任单位、整改部门与问题状态' },
  { key: 'columns', label: '列名映射', hint: 'Excel 列与角色的对应' },
  { key: 'posts', label: '岗位对应关系', hint: '工单执行岗位 → 整改人' },
  { key: 'names', label: '部门显示名', hint: '汇报材料里换个叫法' },
  { key: 'data', label: '数据源', hint: '自动读上次导出的清单' }
]

function newId(): string {
  return crypto.randomUUID()
}

export default function Settings(): ReactNode {
  const { config, ready, update, flush, reload } = useConfig()
  const [tab, setTab] = useState<Tab>('scope')
  const [cfgPath, setCfgPath] = useState('')
  const [restoring, setRestoring] = useState(false)
  const [restoreMsg, setRestoreMsg] = useState('')
  const [diagBusy, setDiagBusy] = useState(false)
  const [diag, setDiag] = useState<{ dir: string; files: string[]; error?: string } | null>(null)

  // 显示程序实际在读哪个文件。排查"改了配置怎么没生效"时先看这个——
  // 有可能程序读的是另一个路径，或者窗口是很久以前启动的、还停在旧配置上。
  useEffect(() => {
    void window.api.config.path().then(setCfgPath)
  }, [])

  // 离开设置页时把还没落盘的改动写掉
  useEffect(() => {
    return () => {
      void flush()
    }
  }, [flush])

  if (!ready) {
    return (
      <div className="page p5">
        <PageHead title="设置中心" />
        <div className="empty-state">正在读取配置…</div>
      </div>
    )
  }

  return (
    <div className="page p5">
      <PageHead
        title="设置中心"
        desc="这里的改动即时生效、自动保存，不需要重启程序。配置存在应用数据目录的 JSON 文件里，重装或升级都不会丢。"
        actions={
          <>
            <button
              type="button"
              className="btn btn-default"
              disabled={diagBusy}
              title="把运行环境、各文件的状态和最近的运行日志打包到一个文件夹里。程序哪里不对时，把那个文件夹发过来就能定位。"
              onClick={() => {
                void (async () => {
                  setDiagBusy(true)
                  setDiag(null)
                  try {
                    setDiag(await window.api.diag.generate())
                  } catch (e) {
                    setDiag({ dir: '', files: [], error: readableError(e) })
                  } finally {
                    setDiagBusy(false)
                  }
                })()
              }}
            >
              {diagBusy ? '正在生成…' : '生成诊断报告'}
            </button>
            <button
              type="button"
              className="btn btn-default"
              disabled={restoring}
              title="把程序内置的范围方案和岗位对应关系补回来。已存在的条目不会被覆盖。"
              onClick={() => {
                void (async () => {
                  setRestoring(true)
                  setRestoreMsg('')
                  try {
                    await window.api.config.restorePresets()
                    await reload()
                    setRestoreMsg('已恢复内置的预置数据。')
                  } catch (e) {
                    setRestoreMsg(`恢复失败：${(e as Error).message}`)
                  } finally {
                    setRestoring(false)
                  }
                })()
              }}
            >
              {restoring ? '恢复中…' : '恢复预置数据'}
            </button>
            <button
              type="button"
              className="btn btn-default"
              onClick={() => void window.api.config.revealFolder()}
            >
              打开配置所在文件夹
            </button>
          </>
        }
      />

      {restoreMsg ? <div className="settings-cfgpath">{restoreMsg}</div> : null}

      {diag ? (
        <div className={diag.error ? 'settings-diag is-bad' : 'settings-diag'}>
          {diag.error ? (
            <span>生成诊断报告失败：{diag.error}</span>
          ) : (
            <>
              <span>
                已生成 <b>{diag.files.length}</b> 个文件到：
                <span className="selectable">{diag.dir}</span>
              </span>
              <span className="settings-diag-hint">
                报告里只有运行环境、文件路径和计数，<strong>不含隐患内容和人员名单</strong>。
                反馈问题时把整个文件夹发过来即可。
              </span>
              <button
                type="button"
                className="btn btn-default btn-sm"
                onClick={() => void window.api.diag.reveal(diag.dir)}
              >
                打开文件夹
              </button>
            </>
          )}
        </div>
      ) : null}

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

      <div className="settings-cfgpath" title={cfgPath}>
        配置文件：<span className="selectable">{cfgPath || '读取中…'}</span>
        <span className="settings-cfgcount">
          已载入：范围方案 {config.scope.schemes.length} 套、 岗位对应关系{' '}
          {config.postAssignments.length} 条、 预设规则 {config.filterRules.length} 条
        </span>
      </div>

      {tab === 'scope' ? <ScopeTab config={config} update={update} /> : null}
      {tab === 'columns' ? <ColumnsTab config={config} update={update} /> : null}
      {tab === 'posts' ? <PostsTab config={config} update={update} /> : null}
      {tab === 'names' ? <DeptNamesTab config={config} update={update} /> : null}
      {tab === 'data' ? <DataTab config={config} update={update} /> : null}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 我负责的范围
// ---------------------------------------------------------------------------

interface TabProps {
  config: AppConfig
  update: (updater: (prev: AppConfig) => AppConfig) => void
}

function ScopeTab({ config, update }: TabProps): ReactNode {
  const { schemes, activeId } = config.scope

  const addScheme = (): void => {
    const id = newId()
    const scheme: ScopeScheme = {
      id,
      name: `方案${String.fromCharCode(65 + schemes.length)}`,
      responsibleDepts: [],
      rectifyDepts: []
    }
    update((prev) => ({
      ...prev,
      scope: {
        // 第一个方案建好就直接启用，省得用户再点一次
        activeId: prev.scope.schemes.length === 0 ? id : prev.scope.activeId,
        schemes: [...prev.scope.schemes, scheme]
      }
    }))
  }

  const patchScheme = (id: string, patch: Partial<ScopeScheme>): void => {
    update((prev) => ({
      ...prev,
      scope: {
        ...prev.scope,
        schemes: prev.scope.schemes.map((s) => (s.id === id ? { ...s, ...patch } : s))
      }
    }))
  }

  const removeScheme = (id: string): void => {
    update((prev) => {
      const rest = prev.scope.schemes.filter((s) => s.id !== id)
      return {
        ...prev,
        scope: {
          activeId: prev.scope.activeId === id ? (rest[0]?.id ?? null) : prev.scope.activeId,
          schemes: rest
        }
      }
    })
  }

  return (
    <div className="settings-panel">
      <div className="settings-intro">
        把「我负责的责任部门」和「我负责的整改部门」在这里登记成方案。筛选和重点隐患模块会直接引用<strong>当前启用</strong>的方案，
        所以换片区时只要切换方案，不用改任何筛选规则。
      </div>

      <div className="settings-toolbar">
        <button type="button" className="btn btn-primary" onClick={addScheme}>
          新建方案
        </button>
        <span className="settings-toolbar-hint">
          {schemes.length === 0
            ? '还没有方案，点左边按钮建一个'
            : `共 ${schemes.length} 套方案，当前启用：${schemes.find((s) => s.id === activeId)?.name ?? '无'}`}
        </span>
      </div>

      {schemes.length === 0 ? (
        <div className="empty-state">
          <span className="empty-title">还没有任何范围方案</span>
          <span className="empty-hint">
            新建一套方案后，把部门名逐个加进去即可。名称和内容随时可以改，改动会立刻影响筛选结果。
          </span>
        </div>
      ) : (
        <div className="scheme-list">
          {schemes.map((s) => {
            const active = s.id === activeId
            return (
              <div key={s.id} className={`scheme-card${active ? ' is-active' : ''}`}>
                <div className="scheme-head">
                  <label className="scheme-pick">
                    <input
                      type="radio"
                      name="active-scheme"
                      checked={active}
                      onChange={() =>
                        update((prev) => ({ ...prev, scope: { ...prev.scope, activeId: s.id } }))
                      }
                    />
                    <span className="scheme-pick-text">{active ? '当前启用' : '设为启用'}</span>
                  </label>

                  <input
                    className="input scheme-name"
                    value={s.name}
                    placeholder="方案名称，如「方案A」"
                    onChange={(e) => patchScheme(s.id, { name: e.target.value })}
                  />

                  <button
                    type="button"
                    className="btn btn-default btn-sm scheme-del"
                    onClick={() => removeScheme(s.id)}
                  >
                    删除方案
                  </button>
                </div>

                <div className="scheme-body">
                  {/* 两栏并排，样式必须拉开：整改部门才是真正决定筛选和统计口径的那个，
                      责任部门大多数情况下是空着的。做得一样的话用户分不清哪个在起作用。 */}
                  <div className="field field-muted">
                    <span className="field-label">
                      我负责的责任部门
                      <span className="field-tag field-tag-muted">可留空</span>
                    </span>
                    <span className="field-hint">
                      只管整改、不管责任部门的话，这一栏留空就行——留空时筛选规则里别用「我负责的责任部门」那个条件。
                    </span>
                    <ChipsInput
                      values={s.responsibleDepts}
                      onChange={(next) => patchScheme(s.id, { responsibleDepts: next })}
                      placeholder="如「开发管理部」，回车添加"
                      emptyHint="还没登记责任部门（留空也可以）"
                      tone="muted"
                    />
                  </div>

                  <div className="field field-accent">
                    <span className="field-label">
                      我负责的整改部门
                      <span className="field-tag field-tag-accent">决定筛选口径</span>
                    </span>
                    <span className="field-hint">
                      这一栏才是有用的那个：筛选、统计、重点隐患 PPT 都按它挑数据。
                    </span>
                    <ChipsInput
                      values={s.rectifyDepts}
                      onChange={(next) => patchScheme(s.id, { rectifyDepts: next })}
                      placeholder="如「部门A」，回车添加"
                      emptyHint="还没登记整改部门"
                    />
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* 问题状态清单是全局的（不属于哪套范围方案）——
          内置规则「我负责的整改中隐患」和默认提醒规则都引用它 */}
      <div className="scheme-card">
        <div className="scheme-body is-single">
          <div className="field field-accent">
            <span className="field-label">
              未关闭的问题状态
              <span className="field-tag field-tag-accent">决定「整改中隐患」口径</span>
            </span>
            <span className="field-hint">
              内置规则「我负责的整改中隐患」和默认提醒规则只认这些状态的问题。
              系统里出现新的状态（比如「已转隐患」）时，在这里加上就行，改完立即生效。
            </span>
            <ChipsInput
              values={config.openStatuses}
              onChange={(next) => update((prev) => ({ ...prev, openStatuses: next }))}
              placeholder="如「已转隐患」，回车添加"
              emptyHint="还没登记问题状态——这样筛选会一条都匹配不到"
            />
          </div>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 列名映射
// ---------------------------------------------------------------------------

function ColumnsTab({ config, update }: TabProps): ReactNode {
  const hasSeen = config.lastSeenColumns.length > 0

  const optionsFor = useMemo(() => {
    return (role: ColumnRole): string[] => {
      const set = new Set<string>()
      for (const c of config.lastSeenColumns) set.add(c)
      set.add(config.columnMapping[role])
      set.add(DEFAULT_COLUMN_MAPPING[role])
      return [...set].filter(Boolean).sort((a, b) => a.localeCompare(b, 'zh-CN'))
    }
  }, [config.lastSeenColumns, config.columnMapping])

  const setMapping = (role: ColumnRole, value: string): void => {
    update((prev) => ({
      ...prev,
      columnMapping: { ...prev.columnMapping, [role]: value }
    }))
  }

  const resetAll = (): void => {
    update((prev) => ({ ...prev, columnMapping: { ...DEFAULT_COLUMN_MAPPING } }))
  }

  return (
    <div className="settings-panel">
      <div className="settings-intro">
        系统导出的列名可能变，这里告诉工作台「哪一列是什么」。左边是工作台认识的角色，右边选对应的 Excel 列名。
        标了<strong>必填</strong>的角色没配对时，用到它的功能会不可用。
      </div>

      {hasSeen ? (
        <div className="settings-note settings-note-ok">
          已从你上次导入的文件里识别到 <strong>{config.lastSeenColumns.length}</strong> 个列名，下拉框里可以直接选。
        </div>
      ) : (
        <div className="settings-note">
          还没有导入过 Excel，下拉框里目前只有默认列名。导入一次文件后，这里会列出你文件里真实的列名。
        </div>
      )}

      <div className="settings-toolbar">
        <button type="button" className="btn btn-default" onClick={resetAll}>
          全部恢复为默认列名
        </button>
      </div>

      <div className="card">
        <div className="card-body card-body-flush">
          <table className="kv-table">
            <thead>
              <tr>
                <th style={{ width: 150 }}>工作台角色</th>
                <th style={{ width: 220 }}>对应的 Excel 列名</th>
                <th>说明</th>
              </tr>
            </thead>
            <tbody>
              {COLUMN_ROLES.map((role) => (
                <tr key={role.key}>
                  <td>
                    <span className="role-label">{role.label}</span>
                    {role.required ? <span className="tag tag-warn role-required">必填</span> : null}
                  </td>
                  <td>
                    <select
                      className="select kv-select"
                      value={config.columnMapping[role.key]}
                      onChange={(e) => setMapping(role.key, e.target.value)}
                    >
                      {optionsFor(role.key).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="kv-hint">{role.hint || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// 数据源（自动读上次导出的清单）
// ---------------------------------------------------------------------------

function folderOf(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return i > 0 ? p.slice(0, i) : p
}

function baseOf(p: string): string {
  const i = Math.max(p.lastIndexOf('\\'), p.lastIndexOf('/'))
  return i >= 0 ? p.slice(i + 1) : p
}

/**
 * 从导出文件名里推出「文件名特征」——每次导出都不变的那一截。
 *
 * 系统导出的名字通常带时间戳，比如
 *   问题跟踪 - 2026-09-14T171525.803.xlsx
 *   隐患台账_20260914_1715.xlsx
 * 把末尾的时间戳摘掉，剩下的部分才能用来在文件夹里认出后续的导出。
 * 推错了用户可以直接改。
 */
function deriveNameFilter(fileName: string): string {
  const base = fileName.replace(/\.(xlsx|xlsm)$/i, '')
  const stripped = base
    .replace(
      /[\s_\-–—(（]*\d{4}[-./年]\d{1,2}[-./月]\d{1,2}([T\s]\d{2}:?\d{0,2}:?\d{0,2}(\.\d+)?)?[)）]?\s*$/u,
      ''
    )
    .replace(/[\s_\-–—(（]*\d{8}([_\s]\d{2,6})?[)）]?\s*$/u, '')
    .trim()
  return stripped.length >= 2 ? stripped : base
}

function DataTab({ config, update }: TabProps): ReactNode {
  const a = config.autoImport
  const [found, setFound] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [msg, setMsg] = useState('')

  const patch = (p: Partial<typeof a>): void => {
    update((prev) => ({ ...prev, autoImport: { ...prev.autoImport, ...p } }))
  }

  // 文件夹或关键字变了就看看能找到什么，让用户马上知道配对没有
  useEffect(() => {
    if (!a.folder) {
      setFound(null)
      return
    }
    let alive = true
    setChecking(true)
    void window.api.data
      .previewNewest(a.folder, a.nameFilter)
      .then((n) => {
        if (alive) setFound(n)
      })
      .finally(() => {
        if (alive) setChecking(false)
      })
    return () => {
      alive = false
    }
  }, [a.folder, a.nameFilter])

  const pickSample = (): void => {
    void (async () => {
      const p = await window.api.dialog.pickExcel()
      if (!p) return
      const name = baseOf(p)
      patch({ folder: folderOf(p), nameFilter: deriveNameFilter(name), enabled: true })
      setMsg(`已认出：文件夹和文件名特征都填好了，请核对一下`)
    })()
  }

  const pickFolder = (): void => {
    void (async () => {
      const p = await window.api.dialog.pickFolder()
      if (p) patch({ folder: p })
    })()
  }

  const loadNow = (): void => {
    void (async () => {
      setMsg('')
      const r = await window.api.data.autoLoad()
      setMsg(r.loaded ? `已载入：${baseOf(r.path ?? '')}` : `没有载入：${r.reason ?? ''}`)
    })()
  }

  return (
    <div className="settings-panel">
      <div className="settings-intro">
        你每次都把隐患清单导出到同一个位置。在这里<strong>选一次上次导出的那个文件</strong>，
        程序就记住了——以后打开工作台自动读最新的一份，导出了新版本、切回窗口时也会自动跟上，
        不用再手动导入。
      </div>

      <div className="settings-toolbar">
        <button type="button" className="btn btn-primary" onClick={pickSample}>
          选择上次导出的文件
        </button>
        <button type="button" className="btn btn-default" onClick={pickFolder}>
          只选文件夹
        </button>
        <button
          type="button"
          className="btn btn-default"
          disabled={!a.folder}
          onClick={loadNow}
        >
          立即载入一次
        </button>
      </div>

      {msg ? <div className="settings-note settings-note-ok">{msg}</div> : null}

      <div className="card">
        <div className="card-body">
          <div className="field">
            <span className="field-label">
              <label>
                <input
                  type="checkbox"
                  checked={a.enabled}
                  onChange={(e) => patch({ enabled: e.target.checked })}
                />{' '}
                打开工作台时自动载入
              </label>
            </span>
          </div>

          <div className="field">
            <span className="field-label">导出文件夹</span>
            <input
              className="input"
              value={a.folder}
              placeholder="例如 D:\我的台账\隐患导出"
              onChange={(e) => patch({ folder: e.target.value })}
            />
          </div>

          <div className="field">
            <span className="field-label">文件名里包含</span>
            <input
              className="input"
              value={a.nameFilter}
              placeholder="例如 问题跟踪"
              onChange={(e) => patch({ nameFilter: e.target.value })}
            />
            <span className="field-hint">
              那个文件夹里往往还有别的表（人员名单之类），填上文件名里不变的那一段就能只认出你的导出。
              导出文件名里带的日期时间会自动去掉。
            </span>
          </div>

          <div className="field">
            <span className="field-label">这个文件夹里现在找得到的最新文件</span>
            <span className="field-hint">
              {!a.folder
                ? '还没设置文件夹'
                : checking
                  ? '正在查找…'
                  : found
                    ? `✓ ${found}`
                    : a.nameFilter
                      ? `✗ 没找到名字含「${a.nameFilter}」的 Excel——检查一下文件名特征填对没有`
                      : '✗ 这个文件夹里没有 Excel 文件'}
            </span>
          </div>

          {a.lastLoadedPath ? (
            <div className="field">
              <span className="field-label">上次自动载入的</span>
              <span className="field-hint selectable">
                {baseOf(a.lastLoadedPath)}
                {a.lastLoadedAt
                  ? `（${new Date(a.lastLoadedAt).toLocaleString('zh-CN')}）`
                  : ''}
              </span>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  )
}


function PostsTab({ config, update }: TabProps): React.ReactElement {
  const rows = config.postAssignments

  const addRow = (): void => {
    update((prev) => ({
      ...prev,
      postAssignments: [...prev.postAssignments, { dutyPost: '', rectifyDept: '', rectifier: '' }]
    }))
  }

  const patchRow = (index: number, patch: Partial<(typeof rows)[number]>): void => {
    update((prev) => ({
      ...prev,
      postAssignments: prev.postAssignments.map((r, i) => (i === index ? { ...r, ...patch } : r))
    }))
  }

  const removeRow = (index: number): void => {
    update((prev) => ({
      ...prev,
      postAssignments: prev.postAssignments.filter((_, i) => i !== index)
    }))
  }

  return (
    <div className="settings-panel">
      <div className="settings-intro">
        数据里的「工单执行岗位」和各系统的岗位名单写法不完全一致，这里手工把两边对齐：
        指定某个<strong>岗位</strong>对应哪个<strong>整改人</strong>。对齐后，统计表和提醒就能正确归到人。
        同一个岗位在不同部门对应不同人时，用「整改部门」这一列区分。
        <br />
        列表里只放<strong>「我负责的整改部门」范围内</strong>的对应关系——范围在「我负责的范围」那一页随时可以增删；
        范围里新加的部门，如果自动带不出对应关系，点「新增一行」手工补上即可。
      </div>

      <div className="settings-toolbar">
        <button type="button" className="btn btn-primary" onClick={addRow}>
          新增一行
        </button>
        <span className="settings-toolbar-hint">共 {rows.length} 条对应关系</span>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">
          <span className="empty-title">还没有配置对应关系</span>
          <span className="empty-hint">
            点「新增一行」手工录入：左边填数据里的岗位原文，中间填它属于哪个整改部门，右边填对应的人。
          </span>
        </div>
      ) : (
        <div className="card">
          <div className="card-body card-body-flush">
            <table className="kv-table">
              <thead>
                <tr>
                  <th>工单执行岗位</th>
                  <th style={{ width: 200 }}>整改部门（用于区分同名岗位）</th>
                  <th style={{ width: 180 }}>对应整改人</th>
                  <th style={{ width: 70 }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  // 这一行是用户正在编辑的草稿，没有稳定主键，用下标做 key 是可以的
                  <tr key={i}>
                    <td>
                      <input
                        className="input kv-input"
                        value={row.dutyPost}
                        placeholder="如「电力技术管理」"
                        onChange={(e) => patchRow(i, { dutyPost: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="input kv-input"
                        value={row.rectifyDept}
                        placeholder="如「部门C」"
                        onChange={(e) => patchRow(i, { rectifyDept: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="input kv-input"
                        value={row.rectifier}
                        placeholder="如「人员04」"
                        onChange={(e) => patchRow(i, { rectifier: e.target.value })}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-default btn-sm"
                        onClick={() => removeRow(i)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}

// ---------------------------------------------------------------------------
// 部门显示名
// ---------------------------------------------------------------------------

function DeptNamesTab({ config, update }: TabProps): React.ReactElement {
  const rows = config.deptDisplayNames
  const scheme = config.scope.schemes.find((s) => s.id === config.scope.activeId)
  // 候选原名直接用当前方案里登记的部门，省得手打、也避免打错字对不上
  const candidates = scheme?.rectifyDepts ?? []

  const addRow = (): void => {
    update((prev) => ({
      ...prev,
      deptDisplayNames: [...prev.deptDisplayNames, { from: '', to: '' }]
    }))
  }

  const patchRow = (index: number, patch: Partial<(typeof rows)[number]>): void => {
    update((prev) => ({
      ...prev,
      deptDisplayNames: prev.deptDisplayNames.map((r, i) =>
        i === index ? { ...r, ...patch } : r
      )
    }))
  }

  const removeRow = (index: number): void => {
    update((prev) => ({
      ...prev,
      deptDisplayNames: prev.deptDisplayNames.filter((_, i) => i !== index)
    }))
  }

  return (
    <div className="settings-panel">
      <div className="settings-intro">
        台账里的部门全称太长、或者和汇报材料里的叫法不一致时，在这里换一个<strong>给人看的名字</strong>。
        比如台账写「部门G」，PPT 和统计表里显示成「部门G简称」。
        <br />
        <strong>只换标签，不影响筛选和口径。</strong>
        匹配数据用的始终是左边那个原名——把原名改掉的话，台账里那些记录就一条都筛不到了。
      </div>

      <div className="settings-toolbar">
        <button type="button" className="btn btn-primary" onClick={addRow}>
          新增一行
        </button>
        <span className="settings-toolbar-hint">
          {rows.length > 0 ? `共 ${rows.length} 条` : '没有配置时，各部门用原名显示'}
        </span>
      </div>

      {rows.length === 0 ? (
        <div className="empty-state">
          <span className="empty-title">还没有配置显示名</span>
          <span className="empty-hint">
            点「新增一行」，左边填数据里的部门原名，右边填想显示成什么。
          </span>
        </div>
      ) : (
        <div className="card">
          <div className="card-body card-body-flush">
            <table className="kv-table">
              <thead>
                <tr>
                  <th>数据里的部门原名（匹配用）</th>
                  <th style={{ width: 240 }}>显示成</th>
                  <th style={{ width: 70 }} />
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => (
                  // 这一行是用户正在编辑的草稿，没有稳定主键，用下标做 key 是可以的
                  <tr key={i}>
                    <td>
                      <input
                        className="input kv-input"
                        list="dept-name-candidates"
                        value={row.from}
                        placeholder="如「部门G」"
                        onChange={(e) => patchRow(i, { from: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        className="input kv-input"
                        value={row.to}
                        placeholder="如「部门G简称」"
                        onChange={(e) => patchRow(i, { to: e.target.value })}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-default btn-sm"
                        onClick={() => removeRow(i)}
                      >
                        删除
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <datalist id="dept-name-candidates">
              {candidates.map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </div>
        </div>
      )}
    </div>
  )
}
