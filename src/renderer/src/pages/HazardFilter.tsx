import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { FilterPage, FilterRunResult, FilterSessionState } from '@shared/data'
import type { Condition, FilterRule, SavedFilter, ScopeField } from '@shared/filter'
import { CONDITION_KINDS, describeCondition, describeRule, roleRef, rawRef } from '@shared/filter'
import { NAME_TOKENS, defaultFileName, renderFileName } from '@shared/naming'
import { COLUMN_ROLES, type ColumnRole } from '@shared/types'
import type { SortOrder } from '../components/DataTable'
import DataTable, { type TableColumn } from '../components/DataTable'
import type { NavKey } from '../components/SideNav'
import ConditionEditor, { type ColumnOption } from '../components/ConditionEditor'
import PageHead from '../components/PageHead'
import Wizard from '../components/Wizard'
import { useConfig } from '../store/config'
import './HazardFilter.css'

const STEPS = [
  { title: '上传文件', brief: '选 Excel' },
  { title: '确认字段', brief: '工作表与表头' },
  { title: '执行筛选', brief: '预设 + 二次叠加' },
  { title: '导出结果', brief: '保持原格式' }
]

/**
 * 默认优先显示的列，按重要性排。
 *
 * 数据表有二十几列，全铺出来必然要横向拖，看的时候反而抓不住重点。
 * 这几列是"看完就知道这条隐患是什么、归谁、什么时候到期"的最小集合，
 * 加起来宽度也刚好放得下；其余的用「显示列」按需勾出来。
 */
const DEFAULT_VISIBLE_ROLES: ColumnRole[] = [
  'index',
  'description',
  'severity',
  'status',
  'responsibleDept',
  'rectifyDept',
  'rectifier',
  'deadline'
]

/**
 * 按列名猜一个合适的列宽。
 * 表格是 table-layout: fixed，不指定宽度的话所有列等分，
 * 日期会被压成「2026-0…」这种没法读的样子，而问题描述这种长文本又嫌窄。
 */
function guessWidth(title: string): number {
  if (/描述|措施|进度|建议|分析|原因|理由|备注/.test(title)) return 280
  if (/时间|日期|期限/.test(title)) return 112
  if (/序号/.test(title)) return 60
  if (/是否|程度|等级|专业|状态|问题|来源/.test(title)) return 90
  return 120
}

function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`
}

interface Props {
  /** 跳到别的模块。最后一步用它把用户送到下一环，省得回导航里点 */
  onNavigate?: (key: NavKey) => void
}

export default function HazardFilter({ onNavigate }: Props): ReactNode {
  const { config, ready, update } = useConfig()

  const [step, setStep] = useState(0)
  const [session, setSession] = useState<FilterSessionState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // --- 第 3 步的状态 ---
  const [ruleId, setRuleId] = useState<string>('')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState<{ conditions: Condition[]; combinator: 'and' | 'or' }>({
    conditions: [],
    combinator: 'and'
  })
  const [extra, setExtra] = useState<{ conditions: Condition[]; combinator: 'and' | 'or' }>({
    conditions: [],
    combinator: 'and'
  })
  const [result, setResult] = useState<FilterRunResult | null>(null)
  const [pageData, setPageData] = useState<FilterPage | null>(null)
  const [saveName, setSaveName] = useState('')
  /** 用户手工挑的显示列；null 表示还没动过，按默认规则自动决定 */
  const [pickedCols, setPickedCols] = useState<string[] | null>(null)
  const [colPickerOpen, setColPickerOpen] = useState(false)
  const [tbl, setTbl] = useState({
    page: 1,
    pageSize: 200,
    sortKey: null as string | null,
    sortOrder: 'asc' as SortOrder
  })

  // --- 第 4 步 ---
  const [exportMsg, setExportMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  useEffect(() => {
    if (!ready) return
    void window.api.filter.getState().then((s) => {
      setSession(s)
      if (s.imported) setStep((cur) => (cur === 0 ? 1 : cur))
    })
  }, [ready])

  // 主进程自动载入了新导出的隐患清单 → 这边的数据源也要跟上
  useEffect(() => {
    return window.api.data.onChanged((reason) => {
      void window.api.filter.getState().then((s) => {
        setSession(s)
        if (s.imported) setStep((cur) => (cur === 0 ? 1 : cur))
        // 数据换了，之前的筛选结果作废
        setResult(null)
        setPageData(null)
      })
      setError(reason)
      setTimeout(() => setError(null), 6000)
    })
  }, [])

  const rules = config.filterRules
  const activeRule = useMemo<FilterRule | null>(
    () => rules.find((r) => r.id === ruleId) ?? null,
    [rules, ruleId]
  )

  // 选中预设变化时，把它的条件装进草稿
  useEffect(() => {
    if (!activeRule) return
    setDraft({
      conditions: activeRule.conditions.map((c) => ({ ...c })),
      combinator: activeRule.combinator
    })
  }, [activeRule])

  // 默认选中第一条预设
  useEffect(() => {
    if (!ruleId && rules.length > 0) setRuleId(rules[0].id)
  }, [rules, ruleId])

  // ---------------------------------------------------------------- 文件

  const doImport = async (): Promise<void> => {
    setError(null)
    const path = await window.api.dialog.pickExcel()
    if (!path) return
    setBusy(true)
    try {
      const s = await window.api.filter.import(path)
      setSession(s)
      setResult(null)
      setPageData(null)
      update((prev) => ({
        ...prev,
        lastSeenColumns: s.imported?.allColumns ?? prev.lastSeenColumns
      }))
      setStep(1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const toggleSheet = async (name: string, enabled: boolean): Promise<void> => {
    const s = await window.api.filter.setSheet(name, enabled)
    setSession(s)
    setResult(null)
    setPageData(null)
  }

  const changeHeaderRow = async (name: string, row: number): Promise<void> => {
    if (!Number.isFinite(row) || row < 1) return
    const s = await window.api.filter.setHeaderRow(name, row)
    setSession(s)
    setResult(null)
    setPageData(null)
  }

  // ---------------------------------------------------------------- 筛选

  /** 可选的列：已映射的角色在前，没映射的自定义列在后 */
  const columnOptions = useMemo<ColumnOption[]>(() => {
    const present = new Set<string>()
    for (const sh of session?.sheets ?? []) {
      if (!sh.enabled) continue
      for (const h of sh.headers) present.add(h)
    }
    const out: ColumnOption[] = []
    const usedHeaders = new Set<string>()

    for (const role of COLUMN_ROLES) {
      const header = config.columnMapping[role.key]
      if (!header || !present.has(header)) continue
      usedHeaders.add(header)
      // 角色名和实际列名一样时别显示成「整改部门（整改部门）」
      const label = role.label === header ? header : `${role.label}（${header}）`
      out.push({ ref: roleRef(role.key), label, header })
    }
    for (const h of present) {
      if (usedHeaders.has(h)) continue
      out.push({ ref: rawRef(h), label: h, header: h })
    }
    return out
  }, [session, config.columnMapping])

  const runConditions = useCallback(
    async (conditions: Condition[]): Promise<void> => {
      setBusy(true)
      try {
        const r = await window.api.filter.run({ conditions, combinator: 'and' })
        setResult(r)
        // 换了条件，列的填充情况可能变了，回到自动决定显示哪些列
        setPickedCols(null)
        setTbl((t) => ({ ...t, page: 1, sortKey: null, sortOrder: 'asc' }))
        const p = await window.api.filter.page(1, tbl.pageSize, null, 'asc')
        setPageData(p)
      } finally {
        setBusy(false)
      }
    },
    [tbl.pageSize]
  )

  const runFilter = useCallback((): void => {
    void runConditions([...draft.conditions, ...extra.conditions])
  }, [runConditions, draft.conditions, extra.conditions])

  const reloadPage = useCallback(
    async (
      page: number,
      pageSize: number,
      sortKey: string | null,
      sortOrder: SortOrder
    ): Promise<void> => {
      const p = await window.api.filter.page(page, pageSize, sortKey, sortOrder)
      setPageData(p)
    },
    []
  )

  const loadValues = useCallback(
    (header: string): Promise<string[]> => window.api.filter.distinct(header),
    []
  )

  /** 某份范围名单是不是空的——用于在条件编辑器里给出明确警告 */
  const isScopeEmpty = useCallback(
    (field: ScopeField): boolean => {
      const scheme = config.scope.schemes.find((s) => s.id === config.scope.activeId)
      if (!scheme) return true
      return (scheme[field] ?? []).length === 0
    },
    [config.scope]
  )

  const saveRule = (): void => {
    if (!activeRule) return
    update((prev) => ({
      ...prev,
      filterRules: prev.filterRules.map((r) =>
        r.id === activeRule.id ? { ...r, conditions: draft.conditions, combinator: draft.combinator } : r
      )
    }))
    setEditing(false)
    void runConditions(draft.conditions)
  }

  // --- 另存为记录 ---

  const saveCurrentCombo = (): void => {
    const name = saveName.trim()
    if (!name) return
    const rec: SavedFilter = {
      id: newId('saved'),
      name,
      baseRuleId: activeRule?.id ?? null,
      baseRuleName: activeRule?.name ?? '',
      extraConditions: extra.conditions.map((c) => ({ ...c })),
      createdAt: new Date().toISOString(),
      lastMatchCount: result?.matchCount
    }
    update((prev) => ({ ...prev, savedFilters: [...prev.savedFilters, rec] }))
    setSaveName('')
  }

  /** 一键复现：把当初那套「预设 + 叠加条件」装回来并立刻跑一次 */
  const applySaved = (rec: SavedFilter): void => {
    const baseRule = rules.find((r) => r.id === rec.baseRuleId) ?? null
    if (baseRule) setRuleId(baseRule.id)
    setExtra({ conditions: rec.extraConditions.map((c) => ({ ...c })), combinator: 'and' })
    setEditing(false)
    const baseConds = baseRule?.conditions ?? draft.conditions
    void runConditions([...baseConds, ...rec.extraConditions])
  }

  const deleteSaved = (id: string): void => {
    update((prev) => ({ ...prev, savedFilters: prev.savedFilters.filter((s) => s.id !== id) }))
  }

  const createRule = (): void => {
    const rule: FilterRule = {
      id: newId('rule'),
      name: `新规则 ${config.filterRules.filter((r) => !r.builtIn).length + 1}`,
      combinator: 'and',
      conditions: [{ id: newId('cond'), kind: 'equals', column: '', value: '' }]
    }
    update((prev) => ({ ...prev, filterRules: [...prev.filterRules, rule] }))
    setRuleId(rule.id)
    setEditing(true)
  }

  const deleteRule = (): void => {
    if (!activeRule || activeRule.builtIn) return
    update((prev) => ({
      ...prev,
      filterRules: prev.filterRules.filter((r) => r.id !== activeRule.id)
    }))
    setRuleId('')
    setEditing(false)
  }

  // ---------------------------------------------------------------- 导出

  const baseName = (session?.imported?.fileName ?? '筛选结果').replace(/\.(xlsx|xlsm)$/i, '')

  const suggestedName = useMemo(() => {
    const custom = renderFileName(config.nameTemplate, {
      match: result?.matchCount ?? 0,
      base: baseName
    })
    return custom || defaultFileName(baseName)
  }, [config.nameTemplate, result, baseName])

  const doExport = async (): Promise<void> => {
    setExportMsg(null)
    const target = await window.api.dialog.saveExcel(suggestedName, config.lastExportDir)
    if (!target) return
    setBusy(true)
    try {
      const r = await window.api.filter.export(target)
      const dir = target.replace(/[\\/][^\\/]*$/, '')
      update((prev) => ({ ...prev, lastExportDir: dir }))
      setExportMsg({ kind: 'ok', text: `已导出 ${r.keptRows} 条到 ${r.targetPath}` })
    } catch (e) {
      setExportMsg({ kind: 'err', text: (e as Error).message })
    } finally {
      setBusy(false)
    }
  }

  // ---------------------------------------------------------------- 表格列

  /**
   * 默认显示的列。
   *
   * 两步：先只留**有内容的列**（区域、设备这种整列空的直接去掉），
   * 再优先挑出最该看的几列。挑不出来（换了别的数据、角色对不上）时，
   * 退回"所有有内容的列"，至少不会显示成空的。
   */
  const defaultCols = useMemo(() => {
    if (!result) return []
    const filled = new Set(result.columnStats.filter((c) => c.filled > 0).map((c) => c.name))
    if (filled.size === 0) return []

    const preferred: string[] = []
    for (const role of DEFAULT_VISIBLE_ROLES) {
      const h = config.columnMapping[role]
      if (h && filled.has(h)) preferred.push(h)
    }
    if (preferred.length > 0) return preferred

    return result.columnStats
      .filter((c) => c.filled > 0)
      .map((c) => c.name)
  }, [result, config.columnMapping])

  const visibleCols = useMemo(() => {
    if (!result) return []
    if (pickedCols) {
      // 用当前结果里真实存在的列过滤一遍，避免上一批数据选的列名残留
      const exist = new Set(result.columnStats.map((c) => c.name))
      const kept = pickedCols.filter((c) => exist.has(c))
      if (kept.length > 0) return kept
    }
    return defaultCols
  }, [result, pickedCols, defaultCols])

  const tableColumns = useMemo<TableColumn<Record<string, string>>[]>(
    () =>
      visibleCols.slice(0, 40).map((k) => ({
        key: k,
        title: k,
        width: guessWidth(k),
        sortable: true
      })),
    [visibleCols]
  )

  const toggleCol = (name: string): void => {
    const cur = visibleCols.includes(name)
      ? visibleCols.filter((c) => c !== name)
      : [...visibleCols, name]
    setPickedCols(cur.length > 0 ? cur : [name])
  }

  const imported = session?.imported ?? null
  const canNext = step === 0 ? !!imported : step === 1 ? !!imported : step === 2 ? !!result : false
  /** 导出过没有。下一步（统计表生成）读的就是这份导出文件，没有它那边是空的 */
  const hasExported = !!config.lastFilterExport?.path

  // ---------------------------------------------------------------- 渲染

  const instruction = [
    '第 1 步：选择一个从系统导出的 Excel 文件。解析后会显示工作表、识别到的列和行数。',
    '第 2 步：确认要使用哪些工作表、表头在第几行。列名对不上时，去「设置中心 → 列名映射」调整。',
    '第 3 步：选一个预设规则做初次筛选，再按需叠加二次筛选条件。点「执行筛选」看结果。',
    '第 4 步：确认文件名和保存位置，导出 Excel。导出会保留原表的格式、列宽和合并单元格。'
  ][step]

  return (
    <div className="page p5">
      <PageHead
        title="隐患筛选"
        desc="从隐患排查治理系统导出的 Excel 中筛选出我要的数据，并导出成新表格。"
      />

      <Wizard
        steps={STEPS}
        current={step}
        instruction={instruction}
        onPrev={() => setStep((s) => Math.max(0, s - 1))}
        onNext={() => setStep((s) => Math.min(3, s + 1))}
        nextDisabled={!canNext || step === 3}
        nextLabel={step === 2 ? '去导出' : '下一步'}
        hideNext={step === 3}
        extra={
          imported ? (
            <span className="hf-current">
              当前文件：<b>{imported.fileName}</b>
              {result ? ` · 命中 ${result.matchCount} / ${result.totalCount} 条` : ''}
            </span>
          ) : null
        }
      >
        {error ? <div className="hf-error">{error}</div> : null}

        {/* ---------------------------------------------------- 第 1 步 */}
        {step === 0 ? (
          <div className="hf-step">
            <div className="hf-pick">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void doImport()}
              >
                {busy ? '正在解析…' : '选择 Excel 文件'}
              </button>
              <span className="hf-hint">
                支持 .xlsx / .xlsm。老格式 .xls 请先用 Excel 另存为 .xlsx。
              </span>
            </div>

            {imported ? (
              <div className="card">
                <div className="card-body">
                  <div className="hf-file">
                    <div className="hf-file-name">{imported.fileName}</div>
                    <div className="hf-file-meta">
                      共 {imported.sheets.length} 张工作表 · 数据
                      {' '}
                      {imported.sheets.reduce((n, s) => n + s.dataRows, 0)} 行 · 识别到
                      {' '}
                      {imported.allColumns.length} 个列名
                    </div>
                  </div>
                  {imported.warnings.map((w) => (
                    <div key={w} className="hf-warn">
                      {w}
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="empty-state">
                <span className="empty-title">还没有选择文件</span>
                <span className="empty-hint">点上面的按钮选一个 Excel 文件开始。</span>
              </div>
            )}
          </div>
        ) : null}

        {/* ---------------------------------------------------- 第 2 步 */}
        {step === 1 && session ? (
          <div className="hf-step">
            <table className="hf-sheets">
              <thead>
                <tr>
                  <th style={{ width: 60 }}>启用</th>
                  <th style={{ width: 200 }}>工作表</th>
                  <th style={{ width: 130 }}>表头所在行</th>
                  <th style={{ width: 100 }}>数据行数</th>
                  <th>识别到的列</th>
                </tr>
              </thead>
              <tbody>
                {session.sheets.map((s) => (
                  <tr key={s.name} className={s.enabled ? '' : 'is-off'}>
                    <td>
                      <input
                        type="checkbox"
                        checked={s.enabled}
                        onChange={(e) => void toggleSheet(s.name, e.target.checked)}
                      />
                    </td>
                    <td className="hf-sheet-name">{s.name}</td>
                    <td>
                      <input
                        className="input hf-header-row"
                        type="number"
                        min={1}
                        value={s.headerRow}
                        onChange={(e) => void changeHeaderRow(s.name, Number(e.target.value))}
                      />
                    </td>
                    <td>
                      {s.dataRows}
                      {s.groupRows.length > 0 ? (
                        <span className="hf-group-note" title={`行号 ${s.groupRows.join('、')}`}>
                          已跳过 {s.groupRows.length} 个分组行
                        </span>
                      ) : null}
                    </td>
                    <td className="hf-cols" title={s.headers.join(' | ')}>
                      {s.headers.slice(0, 8).join(' · ')}
                      {s.headers.length > 8 ? ` … 共 ${s.headers.length} 列` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="hf-hint hf-hint-block">
              表头行是自动识别的（会跳过合并的大标题和只有首列有值的分组行）。识别不对就在这里改。
              列名和「设置中心 → 列名映射」对不上时，筛选条件会找不到对应的列，去那边调一下。
            </div>
          </div>
        ) : null}

        {/* ---------------------------------------------------- 第 3 步 */}
        {step === 2 ? (
          <div className="hf-step">
            <section className="hf-section">
              <div className="hf-section-head">
                <h3 className="hf-section-title">① 预设规则</h3>
                <div className="hf-section-actions">
                  <select
                    className="select"
                    value={ruleId}
                    onChange={(e) => {
                      setRuleId(e.target.value)
                      setEditing(false)
                    }}
                  >
                    {rules.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    className="btn btn-default btn-sm"
                    onClick={() => setEditing((v) => !v)}
                  >
                    {editing ? '收起' : '编辑条件'}
                  </button>
                  <button type="button" className="btn btn-default btn-sm" onClick={createRule}>
                    新建规则
                  </button>
                  <button
                    type="button"
                    className="btn btn-default btn-sm"
                    disabled={!activeRule || activeRule.builtIn}
                    title={activeRule?.builtIn ? '内置规则不能删除，但可以改条件' : '删除这条规则'}
                    onClick={deleteRule}
                  >
                    删除
                  </button>
                </div>
              </div>

              {activeRule ? (
                <div className="hf-rule-desc">
                  {activeRule.note ? <div className="hf-note">{activeRule.note}</div> : null}
                  <div className="hf-rule-text">{describeRule(activeRule, hfLabel(config.columnMapping))}</div>
                </div>
              ) : null}

              {editing && activeRule ? (
                <ConditionList
                  conditions={draft.conditions}
                  combinator={draft.combinator}
                  options={columnOptions}
                  loadValues={loadValues}
                  isScopeEmpty={isScopeEmpty}
                  onChange={(conditions) => setDraft((d) => ({ ...d, conditions }))}
                  onCombinator={(combinator) => setDraft((d) => ({ ...d, combinator }))}
                />
              ) : null}

              {editing && activeRule ? (
                <div className="hf-section-actions">
                  <button type="button" className="btn btn-primary btn-sm" onClick={saveRule}>
                    保存到这条预设
                  </button>
                  <button
                    type="button"
                    className="btn btn-default btn-sm"
                    onClick={() =>
                      setDraft({
                        conditions: activeRule.conditions.map((c) => ({ ...c })),
                        combinator: activeRule.combinator
                      })
                    }
                  >
                    放弃改动
                  </button>
                </div>
              ) : null}
            </section>

            <section className="hf-section">
              <div className="hf-section-head">
                <h3 className="hf-section-title">② 二次筛选（叠加在预设结果之上，不影响预设本身）</h3>
              </div>
              <ConditionList
                conditions={extra.conditions}
                combinator="and"
                options={columnOptions}
                loadValues={loadValues}
                isScopeEmpty={isScopeEmpty}
                onChange={(conditions) => setExtra((d) => ({ ...d, conditions }))}
                onCombinator={() => undefined}
                allowEmpty
              />
            </section>

            <section className="hf-section">
              <div className="hf-section-head">
                <h3 className="hf-section-title">③ 另存为记录</h3>
                <div className="hf-section-actions">
                  <input
                    className="input hf-save-name"
                    value={saveName}
                    placeholder="给这次筛选起个名字"
                    onChange={(e) => setSaveName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') saveCurrentCombo()
                    }}
                  />
                  <button
                    type="button"
                    className="btn btn-default btn-sm"
                    disabled={!saveName.trim()}
                    onClick={saveCurrentCombo}
                  >
                    保存当前组合
                  </button>
                </div>
              </div>

              <div className="hf-hint">
                把「用了哪个预设 + 叠加了哪些条件」整条记下来，下次点一下就能复现同样的筛选，
                不用再一条条重新配。
              </div>

              {config.savedFilters.length === 0 ? (
                <div className="hf-hint">还没有保存过记录。</div>
              ) : (
                <table className="hf-saved">
                  <thead>
                    <tr>
                      <th style={{ width: 160 }}>名称</th>
                      <th style={{ width: 170 }}>基于哪个预设</th>
                      <th>叠加的条件</th>
                      <th style={{ width: 90 }}>上次命中</th>
                      <th style={{ width: 130 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {config.savedFilters.map((s) => (
                      <tr key={s.id}>
                        <td className="hf-saved-name">{s.name}</td>
                        <td>{s.baseRuleName || '（原预设已删除）'}</td>
                        <td className="hf-saved-cond">
                          {s.extraConditions.length === 0
                            ? '无'
                            : s.extraConditions
                                .map((c) => describeCondition(c, hfLabel(config.columnMapping)))
                                .join(' 且 ')}
                        </td>
                        <td>{s.lastMatchCount ?? '—'}</td>
                        <td>
                          <button
                            type="button"
                            className="btn btn-default btn-sm"
                            onClick={() => applySaved(s)}
                          >
                            一键复现
                          </button>
                          <button
                            type="button"
                            className="btn btn-default btn-sm hf-saved-del"
                            onClick={() => deleteSaved(s.id)}
                          >
                            删除
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <div className="hf-run">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => runFilter()}
              >
                {busy ? '筛选中…' : '执行筛选'}
              </button>
              {result ? (
                <span className="hf-result">
                  命中 <b>{result.matchCount}</b> 条 / 共 {result.totalCount} 条
                  {result.bySheet.length > 1
                    ? `（${result.bySheet.map((b) => `${b.name} ${b.count}`).join('，')}）`
                    : ''}
                </span>
              ) : (
                <span className="hf-hint">改完条件后点这里跑一次</span>
              )}

              {result ? (
                <div className="hf-colpick">
                  <button
                    type="button"
                    className="btn btn-default"
                    onClick={() => setColPickerOpen((v) => !v)}
                  >
                    显示列（{visibleCols.length} / {result.columnStats.length}）
                  </button>

                  {colPickerOpen ? (
                    <>
                      {/* 点面板外面就关掉 */}
                      <div className="hf-colpick-mask" onClick={() => setColPickerOpen(false)} />
                      <div className="hf-colpick-panel">
                        <div className="hf-colpick-bar">
                          <span className="hf-colpick-title">选择要显示的列</span>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setPickedCols(null)}
                          >
                            恢复默认
                          </button>
                        </div>

                        <div className="hf-colpick-list scroll-thin">
                          {result.columnStats.map((c) => {
                            const on = visibleCols.includes(c.name)
                            return (
                              <label
                                key={c.name}
                                className={`hf-colpick-item${on ? ' is-on' : ''}`}
                              >
                                <input
                                  type="checkbox"
                                  checked={on}
                                  onChange={() => toggleCol(c.name)}
                                />
                                <span className="hf-colpick-name">{c.name}</span>
                                {c.filled === 0 ? (
                                  <span className="hf-colpick-empty">整列为空</span>
                                ) : null}
                              </label>
                            )
                          })}
                        </div>

                        <div className="hf-colpick-bar">
                          <span className="hf-hint">
                            整列为空的列默认不显示，需要时可以勾上
                          </span>
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setColPickerOpen(false)}
                          >
                            完成
                          </button>
                        </div>
                      </div>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>

            {result && pageData ? (
              pageData.total === 0 ? (
                <div className="empty-state">
                  <span className="empty-title">没有匹配的记录</span>
                  <span className="empty-hint">
                    当前条件一条都没命中。放宽条件，或者检查「设置中心 → 我负责的范围」里有没有登记部门。
                  </span>
                </div>
              ) : (
                <DataTable
                  columns={tableColumns}
                  rows={pageData.rows}
                  rowKey={(_, i) => `${pageData.excelRows[i] ?? i}-${i}`}
                  manual={{
                    total: pageData.total,
                    page: tbl.page,
                    pageSize: tbl.pageSize,
                    sortKey: tbl.sortKey,
                    sortOrder: tbl.sortOrder,
                    onPageChange: (p) => {
                      setTbl((t) => ({ ...t, page: p }))
                      void reloadPage(p, tbl.pageSize, tbl.sortKey, tbl.sortOrder)
                    },
                    onPageSizeChange: (size) => {
                      setTbl((t) => ({ ...t, pageSize: size, page: 1 }))
                      void reloadPage(1, size, tbl.sortKey, tbl.sortOrder)
                    },
                    onSortChange: (key, order) => {
                      const next: SortOrder = order ?? 'asc'
                      setTbl((t) => ({ ...t, sortKey: order ? key : null, sortOrder: next, page: 1 }))
                      void reloadPage(1, tbl.pageSize, order ? key : null, next)
                    }
                  }}
                />
              )
            ) : null}
          </div>
        ) : null}

        {/* ---------------------------------------------------- 第 4 步 */}
        {step === 3 ? (
          <div className="hf-step">
            <div className="field">
              <span className="field-label">文件名模板（可留空，留空就用默认名）</span>
              <input
                className="input hf-tpl"
                value={config.nameTemplate}
                placeholder="例如：{base}-我负责-{date}"
                onChange={(e) => update((prev) => ({ ...prev, nameTemplate: e.target.value }))}
              />
              <span className="field-hint">
                可用占位符：
                {NAME_TOKENS.map((t) => `${t.token} ${t.label}`).join('；')}
              </span>
            </div>

            <div className="hf-preview">
              将导出为：<b>{suggestedName}</b>
            </div>

            <div className="hf-export-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !result || result.matchCount === 0}
                onClick={() => void doExport()}
              >
                {busy ? '正在导出…' : '选择位置并导出'}
              </button>
              <span className="hf-hint">
                导出会把原表整份重开、只留命中的行，所以原表的格式、列宽、合并单元格都会保留。
              </span>
            </div>

            {exportMsg ? (
              <div className={exportMsg.kind === 'ok' ? 'hf-ok' : 'hf-error'}>
                {exportMsg.text}
              </div>
            ) : null}

            {/* 一整条链路是「筛选 → 统计 → PPT」，模块一做完正好把用户送过去，
                省得他回左边导航再点一次，也想顺便告诉他下一步靠的是这份导出文件 */}
            <div className="hf-export-row hf-next">
              <button
                type="button"
                className="btn btn-primary"
                disabled={!hasExported}
                onClick={() => onNavigate?.('closedLoop')}
              >
                进入周报 →
              </button>
              <span className="hf-hint">
                {hasExported
                  ? '周报会直接读你刚导出的这份文件，进去就能用。'
                  : '先导出一次——周报用的就是这份导出的文件。'}
              </span>
            </div>

            {!result || result.matchCount === 0 ? (
              <div className="empty-state">
                <span className="empty-title">还没有可导出的结果</span>
                <span className="empty-hint">回到第 3 步先执行一次筛选。</span>
              </div>
            ) : null}
          </div>
        ) : null}
      </Wizard>
    </div>
  )
}

/** 把列引用翻成给用户看的列名 */
function hfLabel(mapping: Record<string, string>) {
  return (ref: string): string => {
    if (ref.startsWith('role:')) return mapping[ref.slice(5)] ?? ref.slice(5)
    if (ref.startsWith('raw:')) return ref.slice(4)
    return ref
  }
}

// ---------------------------------------------------------------------------
// 条件列表
// ---------------------------------------------------------------------------

interface ListProps {
  conditions: Condition[]
  combinator: 'and' | 'or'
  options: ColumnOption[]
  loadValues: (header: string) => Promise<string[]>
  isScopeEmpty: (field: ScopeField) => boolean
  onChange: (next: Condition[]) => void
  onCombinator: (c: 'and' | 'or') => void
  /** 允许一个条件都没有（二次筛选就是可选的） */
  allowEmpty?: boolean
}

function ConditionList({
  conditions,
  combinator,
  options,
  loadValues,
  isScopeEmpty,
  onChange,
  onCombinator,
  allowEmpty = false
}: ListProps): ReactNode {
  const add = (): void => {
    onChange([
      ...conditions,
      { id: newId('cond'), kind: 'contains', column: options[0]?.ref ?? '', value: '' }
    ])
  }

  return (
    <div className="hf-conds">
      {conditions.length === 0 ? (
        <div className="hf-hint">
          {allowEmpty ? '没有叠加条件，就按预设规则的结果走。' : '还没有条件，点下面的「加一个条件」。'}
        </div>
      ) : (
        <>
          {conditions.length > 1 ? (
            <div className="hf-combinator">
              <span className="hf-hint">多个条件之间：</span>
              <select
                className="select hf-combinator-select"
                value={combinator}
                onChange={(e) => onCombinator(e.target.value as 'and' | 'or')}
              >
                <option value="and">全部满足（且）</option>
                <option value="or">满足任意一个（或）</option>
              </select>
            </div>
          ) : null}
          {conditions.map((c, i) => (
            <ConditionEditor
              key={c.id}
              condition={c}
              options={options}
              canRemove={conditions.length > 1 || allowEmpty}
              loadValues={loadValues}
              isScopeEmpty={isScopeEmpty}
              onChange={(next) => onChange(conditions.map((x, j) => (j === i ? next : x)))}
              onRemove={() => onChange(conditions.filter((_, j) => j !== i))}
            />
          ))}
        </>
      )}

      <div className="hf-cond-foot">
        <button type="button" className="btn btn-default btn-sm" onClick={add}>
          加一个条件
        </button>
        {conditions.length > 0 ? (
          <button
            type="button"
            className="btn btn-default btn-sm"
            onClick={() => onChange([])}
          >
            清空条件
          </button>
        ) : null}
        <span className="hf-hint">
          可选类型：{[...CONDITION_KINDS].map((k) => k.label).join('、')}
        </span>
      </div>
    </div>
  )
}
