import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type {
  PptGroup,
  PptPrepareSummary,
  PptPreviewRow,
  PptResult,
  SupervisionSummary
} from '@shared/ppt'
import {
  EMPTY_DEADLINE_TEXT,
  MATCH_STATUS_HEADER,
  SUPERVISION_SLIDE_KEYWORD,
  computeSupervisionTotals
} from '@shared/ppt'
import { readableError } from '@shared/errors'
import type { TableColumn } from '../components/DataTable'
import DataTable from '../components/DataTable'
import PageHead from '../components/PageHead'
import Wizard from '../components/Wizard'
import { useConfig } from '../store/config'
import './ClosedLoopPpt.css'
// 统计表那两张预览表用的还是原来「统计表生成」那页的样式类，跟着一起搬过来了
import './ClosedLoopStats.css'

/**
 * 周报（新版汇报 PPT，4 页）：
 *   第 1 页 HSE 监督助手 —— 监督台账 + 手填三项
 *   第 2 页 气矿跟进重点隐患 —— 重点隐患跟踪表 + 模块一导出（补整改期限）
 *   第 3、4 页 按整改责任人 / 整改部门 —— 同上一份统计
 *
 * 三步走：资料收齐 → 四页预览 → 一次生成。
 */

const STEPS = [
  { title: '收集资料', brief: '来源 + 两份表 + 三项数字' },
  { title: '预览', brief: '四页内容' },
  { title: '生成', brief: '另存一份 4 页 PPT' }
]

/** 模板里一个形状的概况 */
interface TemplateShape {
  name: string
  kind: string
  text?: string
  hasTable: boolean
  hasChart: boolean
  chartSeries?: string[]
}

interface TemplateSlide {
  index: number
  titleShape: string | null
  title: string
  hasTable: boolean
  hasChart: boolean
  shapes: TemplateShape[]
}

interface TemplateInfo {
  path: string
  builtIn: boolean
  slides: TemplateSlide[]
}

interface SrcInfo {
  path: string | null
  fileName: string
  exists: boolean
  rows: number
  error?: string
}

/** 预览表的一行：六列内容 + 匹配状态 */
type PreviewRow = PptPreviewRow & { id: number }

function todayName(): string {
  const d = new Date()
  const p = (n: number): string => String(n).padStart(2, '0')
  return `周报 ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.pptx`
}

/** 把模板那段文字里的数字按顺序换成新值，和 pptgen 的 replace_numbers 同一套规则 */
function fillPreviewText(raw: string, values: string[]): string {
  let i = 0
  return raw.replace(/\d+(?:\.\d+)?%?/g, (m) => (i < values.length ? values[i++] : m))
}

export default function ClosedLoopPpt(): ReactNode {
  const { config, ready, update } = useConfig()

  const [step, setStep] = useState(0)
  const [srcInfo, setSrcInfo] = useState<SrcInfo | null>(null)

  const [ledgerFile, setLedgerFile] = useState<string | null>(null)
  const [supSummary, setSupSummary] = useState<SupervisionSummary | null>(null)

  const [keyFile, setKeyFile] = useState<string | null>(null)
  const [summary, setSummary] = useState<PptPrepareSummary | null>(null)

  const [template, setTemplate] = useState<string | null>(null)
  const [tplInfo, setTplInfo] = useState<TemplateInfo | null>(null)

  /** 第 1 页要手填的「今年累计检查问题隐患」：不给默认值 */
  const [manualTotal, setManualTotal] = useState('')

  const [result, setResult] = useState<PptResult | null>(null)
  const [outputPath, setOutputPath] = useState<string | null>(null)
  const [lastTarget, setLastTarget] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [statsMsg, setStatsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)

  // 监督台账：读 + 算第 1 页的数
  const runSuper = useCallback(async (path: string): Promise<boolean> => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setSupSummary(await window.api.ppt.prepareSupervision(path))
      setLedgerFile(path)
      return true
    } catch (e) {
      setSupSummary(null)
      setError(readableError(e))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  // 重点隐患跟踪：筛范围 + 补期限 + 第 3、4 页统计
  const runPrepare = useCallback(async (path: string): Promise<boolean> => {
    setBusy(true)
    setError(null)
    setResult(null)
    try {
      setSrcInfo(await window.api.source.info())
      setSummary(await window.api.ppt.prepare(path))
      setKeyFile(path)
      return true
    } catch (e) {
      setSummary(null)
      setError(readableError(e))
      return false
    } finally {
      setBusy(false)
    }
  }, [])

  // 底稿：新版 4 页模板
  const loadTemplate = useCallback(async (path: string | null): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      const info = (await window.api.ppt.inspectSupervisionTemplate(path)) as TemplateInfo
      setTplInfo(info)
      setTemplate(info.builtIn ? null : info.path)
    } catch (e) {
      setTplInfo(null)
      setError(readableError(e))
    } finally {
      setBusy(false)
    }
  }, [])

  // 打开页面：把上次选过的东西都读回来
  useEffect(() => {
    if (!ready) return
    void (async () => {
      try {
        setSrcInfo(await window.api.source.info())
      } catch {
        /* 没有也不影响别的 */
      }
    })()
  }, [ready, config.lastFilterExport?.path])

  useEffect(() => {
    if (!ready || !config.lastSupervisionFile) return
    void runSuper(config.lastSupervisionFile)
  }, [ready, config.lastSupervisionFile, runSuper])

  useEffect(() => {
    if (!ready || !config.lastPptKeyFile) return
    void runPrepare(config.lastPptKeyFile)
  }, [ready, config.lastPptKeyFile, config.lastFilterExport?.path, runPrepare])

  useEffect(() => {
    if (!ready) return
    void loadTemplate(config.lastSupervisionTemplate)
  }, [ready, config.lastSupervisionTemplate, loadTemplate])

  const pickLedger = (): void => {
    void (async () => {
      const p = await window.api.dialog.pickExcel()
      if (!p) return
      update((prev) => ({ ...prev, lastSupervisionFile: p }))
      await runSuper(p)
    })()
  }

  const pickKeyFile = (): void => {
    void (async () => {
      const p = await window.api.dialog.pickExcel()
      if (!p) return
      update((prev) => ({ ...prev, lastPptKeyFile: p }))
      await runPrepare(p)
    })()
  }

  const pickTemplate = (): void => {
    void (async () => {
      const p = await window.api.dialog.pickPptx()
      if (!p) return
      update((prev) => ({ ...prev, lastSupervisionTemplate: p }))
      await loadTemplate(p)
    })()
  }

  const useBuiltIn = (): void => {
    update((prev) => ({ ...prev, lastSupervisionTemplate: null }))
    void loadTemplate(null)
  }

  const doGenerate = (target?: string | null): void => {
    void (async () => {
      if (!ledgerFile || !keyFile) return
      if (!cleanTotals) {
        setError('第 1 页手填的「今年累计检查问题隐患」还没填对：要填整数，而且不能小于待整改数。')
        return
      }
      let out = target ?? null
      if (!out) {
        out = await window.api.dialog.savePptx(todayName(), config.lastExportDir)
        if (!out) return
      }
      setBusy(true)
      setError(null)
      setResult(null)
      try {
        const r = await window.api.ppt.generateWeekly({
          ledgerPath: ledgerFile,
          keyFilePath: keyFile,
          templatePath: template,
          outputPath: out,
          manualTotal
        })
        setResult(r)
        setOutputPath(out)
        setLastTarget(out)
        if (!r.ok) setError(r.error ?? '生成失败，没有说明原因。')
        else update((prev) => ({ ...prev, lastExportDir: out!.replace(/[\\/][^\\/]*$/, '') }))
      } catch (e) {
        setError(readableError(e))
      } finally {
        setBusy(false)
      }
    })()
  }

  const doExportStats = (): void => {
    void (async () => {
      setStatsMsg(null)
      const d = new Date()
      const p = (n: number): string => String(n).padStart(2, '0')
      const target = await window.api.dialog.saveExcel(
        `隐患整改统计 ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}.xlsx`,
        config.lastExportDir
      )
      if (!target) return
      setBusy(true)
      try {
        const r = await window.api.stats.export({
          opts: { onlyMyScope: true, useMapping: true },
          targetPath: target,
          period: '',
          source: summary?.sourceFile ?? ''
        })
        setStatsMsg({ kind: 'ok', text: `统计表已导出：${r.targetPath}` })
        update((prev) => ({ ...prev, lastExportDir: target.replace(/[\\/][^\\/]*$/, '') }))
      } catch (e) {
        setStatsMsg({ kind: 'err', text: readableError(e) })
      } finally {
        setBusy(false)
      }
    })()
  }

  // ---------- 派生值 ----------

  /** 已整改 / 整改率 都由手填的总数和台账里的待整改推出来 */
  const cleanTotals = useMemo(
    () => (supSummary ? computeSupervisionTotals(manualTotal, supSummary.pending) : null),
    [manualTotal, supSummary]
  )
  const totalEntered = manualTotal.trim() !== ''

  const supSlide = useMemo(() => {
    if (!tplInfo) return null
    return (
      tplInfo.slides.find(
        (s) =>
          s.hasChart &&
          s.shapes.some((sh) => (sh.text ?? '').includes(SUPERVISION_SLIDE_KEYWORD))
      ) ?? null
    )
  }, [tplInfo])

  const numberShape = useMemo<TemplateShape | null>(() => {
    return supSlide?.shapes.find((sh) => (sh.text ?? '').includes('待整改')) ?? null
  }, [supSlide])

  /** 第 1 页文字里的 7 个数字（顺序和模板里的数字 run 一致） */
  const numberValues = useMemo<string[] | null>(() => {
    if (!supSummary || !cleanTotals) return null
    return [
      String(supSummary.pending),
      cleanTotals.total,
      cleanTotals.rectified,
      cleanTotals.rate,
      String(supSummary.overdue),
      String(supSummary.overdueProd),
      String(supSummary.overdueConstr)
    ]
  }, [supSummary, cleanTotals])

  const previewParagraphs = useMemo<string[]>(() => {
    if (!numberShape?.text || !numberValues) return []
    return fillPreviewText(numberShape.text, numberValues).split('\n')
  }, [numberShape, numberValues])

  const personRows = useMemo(
    () => (supSummary?.byPerson ?? []).map((p, i) => ({ ...p, id: i })),
    [supSummary]
  )
  const personCols = useMemo<TableColumn<(typeof personRows)[number]>[]>(
    () => [
      { key: 'name', title: '整改人', width: 200 },
      { key: 'pending', title: '待整改', width: 120, align: 'right', sortValue: (r) => r.pending },
      { key: 'overdue', title: '超期', width: 120, align: 'right', sortValue: (r) => r.overdue }
    ],
    []
  )

  const previewRows = useMemo<PreviewRow[]>(
    () => (summary?.rows ?? []).map((r, i) => ({ ...r, id: i })),
    [summary]
  )

  const previewCols = useMemo<TableColumn<PreviewRow>[]>(() => {
    const status: TableColumn<PreviewRow> = {
      key: 'status',
      title: MATCH_STATUS_HEADER,
      width: 100,
      render: (row) => (
        <span className={row.deadlineMatched ? 'kh-ok' : 'kh-warn'}>
          {row.deadlineMatched ? '✓ 已关联' : `${EMPTY_DEADLINE_TEXT} 未关联`}
        </span>
      ),
      sortValue: (row) => (row.deadlineMatched ? 1 : 0)
    }
    const widthOf = (h: string): number => {
      if (/描述/.test(h)) return 280
      if (/措施/.test(h)) return 250
      if (/进度/.test(h)) return 200
      if (/时间/.test(h)) return 92
      if (/站场|中心站/.test(h)) return 112
      if (/期限/.test(h)) return 92
      return 110
    }
    const cols: TableColumn<PreviewRow>[] = (summary?.headers ?? []).map((h, ci) => ({
      key: `c${ci}`,
      title: h,
      width: widthOf(h),
      render: (row) => row.cells[ci] ?? ''
    }))
    return [status, ...cols]
  }, [summary])

  /** 第一步还缺哪些资料 */
  const missing = useMemo<string[]>(() => {
    const m: string[] = []
    if (!srcInfo?.exists) m.push('「隐患筛选」导出')
    if (!supSummary) m.push('监督台账')
    if (!summary) m.push('重点隐患跟踪表')
    if (!cleanTotals) m.push('问题总数')
    if (!supSlide) m.push('底稿')
    return m
  }, [srcInfo, supSummary, summary, cleanTotals, supSlide])

  if (!ready) {
    return (
      <div className="page p5">
        <div className="empty-state">正在读取配置…</div>
      </div>
    )
  }

  const total = summary?.rows.length ?? 0
  const sourceBlocked = !!srcInfo && !srcInfo.exists
  const locked = result?.errorCode === 'output-locked'
  const noSidecar = result?.errorCode === 'sidecar-missing'

  const instruction = [
    '第 1 步：把周报要用的资料都选齐——数据来源（隐患筛选导出的那份）、监督台账、重点隐患跟踪表，再填上第 1 页要手填的问题总数。',
    '第 2 步：把四页会填的内容都看一遍：第 1 页 HSE 监督助手、第 2 页重点隐患表格、第 3–4 页两张统计。',
    '第 3 步：确认底稿，生成 PPT。一次生成整份 4 页，另存为新文件，不改底稿原件。'
  ][step]

  const canNext = step === 0 ? missing.length === 0 : step === 1 ? missing.length === 0 : false

  return (
    <div className="page p5">
      <PageHead
        title="周报"
        desc="新版汇报 PPT 共 4 页：第 1 页「HSE 监督助手」来自监督台账；第 2 页是重点隐患表；第 3、4 页是按整改责任人和整改部门的统计。"
      />

      <Wizard
        steps={STEPS}
        current={step}
        instruction={instruction}
        onPrev={() => setStep((s) => Math.max(0, s - 1))}
        onNext={() => setStep((s) => Math.min(2, s + 1))}
        nextDisabled={!canNext || busy}
        nextTitle={step === 0 && missing.length > 0 ? `还缺：${missing.join('、')}` : undefined}
        nextLabel={step === 1 ? '去生成' : '下一步'}
        hideNext={step === 2}
        extra={
          summary && supSummary && step > 0 ? (
            <span className="kh-count">
              待整改 <b>{supSummary.pending}</b> 条 · 将填入 <b>{total}</b> 条隐患
            </span>
          ) : null
        }
      >
        {error ? <div className="kh-error kh-error-block">{error}</div> : null}

        {/* 文件被占用：直接问用户怎么办，而不是甩一个英文报错 */}
        {locked ? (
          <div className="kh-ask">
            <div className="kh-ask-text">
              那个文件现在写不进去——多半是 PowerPoint 正开着它。
              在 PowerPoint 里把它关掉，再点「重新保存」就行。
            </div>
            <div className="kh-actions">
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => doGenerate(lastTarget)}
              >
                我已关掉，重新保存
              </button>
              <button
                type="button"
                className="btn btn-default"
                disabled={busy}
                onClick={() => doGenerate(null)}
              >
                换个文件名
              </button>
            </div>
          </div>
        ) : null}

        {/* ------------------------------------------------ 第 1 步：收集资料 */}
        {step === 0 ? (
          <div className="kh-step">
            <div className="kh-card">
              <div className="kh-card-title">数据来源（模块一导出的那份）</div>
              {!srcInfo?.path ? (
                <div className="kh-empty">
                  还没有「隐患筛选」导出的文件。请先去「隐患筛选」跑一次筛选并导出，
                  再回到这里——第 2 页的「整改期限」和第 3、4 页的统计都要用它。
                </div>
              ) : (
                <>
                  <div className="kh-card-row">
                    <span className={`kh-tag ${srcInfo.exists ? 'kh-tag-accent' : 'kh-tag-bad'}`}>
                      {srcInfo.exists ? `✓ 文件在，${srcInfo.rows} 行` : '✗ 找不到这个文件'}
                    </span>
                    <span className="kh-file selectable">{srcInfo.path}</span>
                  </div>
                  {!srcInfo.exists ? (
                    <div className="kh-note">
                      这个文件可能被移走或删掉了。请先去「隐患筛选」重新导出一份。
                    </div>
                  ) : null}
                </>
              )}
            </div>

            <div className="kh-card">
              <div className="kh-card-title">监督台账（第 1 页）</div>
              <div className="kh-hint">
                监督助手导出的 Excel。程序读其中的「监督记录统计表」——
                待整改 = 问题状态「已提交」，超期 = 待整改且整改期限 ≤ 当天。
              </div>
              {ledgerFile ? (
                <div className="kh-card-row">
                  <span className="kh-tag kh-tag-accent">已选</span>
                  <span className="kh-file selectable">{ledgerFile}</span>
                  {supSummary ? <span className="kh-hint">共 {supSummary.totalRows} 条记录</span> : null}
                </div>
              ) : null}
              <div className="kh-actions">
                <button type="button" className="btn btn-primary" disabled={busy} onClick={pickLedger}>
                  {busy ? '正在读取…' : ledgerFile ? '换一份台账' : '选择监督台账'}
                </button>
              </div>
            </div>

            <div className="kh-card">
              <div className="kh-card-title">重点隐患跟踪表（第 2 页）</div>
              <div className="kh-hint">
                就是那份人工维护的「重点隐患跟踪」Excel。表里要有「整改部门」这一列——
                范围外的记录会先被筛掉。
              </div>
              {keyFile ? (
                <div className="kh-card-row">
                  <span className="kh-tag kh-tag-accent">已选</span>
                  <span className="kh-file selectable">{keyFile}</span>
                </div>
              ) : null}
              <div className="kh-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || sourceBlocked}
                  onClick={pickKeyFile}
                >
                  {busy ? '正在读取…' : keyFile ? '换一份表格' : '选择重点隐患跟踪表'}
                </button>
                {sourceBlocked ? (
                  <span className="kh-hint">先解决上面那个数据来源的问题。</span>
                ) : null}
              </div>
            </div>

            <div className="kh-card">
              <div className="kh-card-title">第 1 页要手填的问题总数</div>
              <div className="kh-hint">
                台账只导出了 {supSummary?.totalRows ?? '一部分'} 条，算不出「今年累计检查问题隐患」，
                请照监督助手系统里的数填。<strong>只填这一个</strong>——未整改用台账里的待整改数，
                已整改和整改率由它推出来。
              </div>
              <div className="kh-sp-form">
                <label className="kh-sp-field">
                  <span>今年累计检查问题隐患</span>
                  <input
                    className="input"
                    inputMode="numeric"
                    placeholder="必填"
                    value={manualTotal}
                    onChange={(e) => setManualTotal(e.target.value)}
                  />
                  <span>项</span>
                </label>
              </div>
              {!cleanTotals ? (
                <div className="kh-warn">
                  {!totalEntered
                    ? '先填「今年累计检查问题隐患」'
                    : supSummary && Number(manualTotal.replace(/[,，\s]/g, '')) < supSummary.pending
                      ? `不能小于待整改数（${supSummary.pending} 条）`
                      : '填的不是数字，请检查一下。'}
                </div>
              ) : (
                <div className="kh-hint">
                  按台账的待整改 {supSummary?.pending ?? 0} 条算：已整改 {cleanTotals.rectified} 项，
                  累计整改率 {cleanTotals.rate}。
                </div>
              )}
            </div>

            <div className="kh-card">
              <div className="kh-card-title">底稿（PPT 模板）</div>
              <div className="kh-hint">
                程序复制一份底稿再填内容，<strong>不会改原件</strong>。不另外指定就用内置的 4 页底稿。
              </div>
              {tplInfo ? (
                <div className="kh-card-row">
                  <span className={`kh-tag ${tplInfo.builtIn ? '' : 'kh-tag-accent'}`}>
                    {tplInfo.builtIn ? '内置底稿' : '已选'}
                  </span>
                  <span className="kh-file selectable">{tplInfo.path}</span>
                </div>
              ) : (
                <div className="kh-note">底稿还没读出来。</div>
              )}
              {tplInfo && !supSlide ? (
                <div className="kh-note">
                  这份底稿里没找到「HSE 监督助手」那一页（要有带图表的第 1 页）。
                  请换一份新版底稿，或者点「用内置底稿」。
                </div>
              ) : null}
              <div className="kh-actions">
                <button type="button" className="btn btn-default" disabled={busy} onClick={pickTemplate}>
                  {tplInfo?.builtIn ? '换一份底稿' : '再换一份'}
                </button>
                {tplInfo && !tplInfo.builtIn ? (
                  <button type="button" className="btn btn-default" disabled={busy} onClick={useBuiltIn}>
                    用内置底稿
                  </button>
                ) : null}
              </div>
            </div>

            {missing.length > 0 ? (
              <div className="kh-warn">还缺：{missing.join('、')}</div>
            ) : null}
          </div>
        ) : null}

        {/* ------------------------------------------------ 第 2 步：预览 */}
        {step === 1 ? (
          <div className="kh-step">
            {supSummary ? (
              <div className="kh-card">
                <div className="kh-card-title">第 1 页 · HSE 监督助手</div>
                <div className="kh-stat-row">
                  <div className="kh-stat">
                    <span className="kh-stat-num">{supSummary.pending}</span>
                    <span className="kh-stat-label">待整改（已提交）</span>
                  </div>
                  <div className="kh-stat">
                    <span className="kh-stat-num">{supSummary.overdue}</span>
                    <span className="kh-stat-label">超期未整改</span>
                  </div>
                  <div className="kh-stat">
                    <span className="kh-stat-num">{supSummary.overdueProd}</span>
                    <span className="kh-stat-label">超期 · 生产隐患</span>
                  </div>
                  <div className="kh-stat">
                    <span className="kh-stat-num">{supSummary.overdueConstr}</span>
                    <span className="kh-stat-label">超期 · 施工隐患</span>
                  </div>
                </div>
                {previewParagraphs.length > 0 ? (
                  <div className="kh-sp-preview">
                    {previewParagraphs.map((p, i) => (
                      <p key={i}>{p}</p>
                    ))}
                  </div>
                ) : null}
                <div className="kh-hint">
                  文字里 7 个数字依次是：待整改 / 今年累计 / 已整改 / 整改率 / 超期 / 生产 / 施工；
                  超期按「整改期限 ≤ 今天（{supSummary.today}，含当天）」算。
                  {supSummary.blankPersonPending > 0
                    ? ` 另有 ${supSummary.blankPersonPending} 条待整改没填整改人，不进图（文字总数照算）。`
                    : ''}
                </div>
                <div className="kh-card-title">图表：按整改人（{supSummary.byPerson.length} 人）</div>
                <DataTable
                  columns={personCols}
                  rows={personRows}
                  rowKey={(r) => String(r.id)}
                  pageSize={50}
                  emptyText="没有待整改的记录"
                />
              </div>
            ) : null}

            {summary ? (
              <div className="kh-card">
                <div className="kh-card-title">第 2 页 · 气矿跟进重点隐患（闭环系统）</div>
                <div className="kh-hint">
                  「{MATCH_STATUS_HEADER}」标出这一行的整改期限是从模块一那份文件里取到的、
                  还是没取到（没取到的填「{EMPTY_DEADLINE_TEXT}」）。表格可以点列头排序、翻页。
                </div>
                <div className="kh-card-row">
                  <span className="kh-tag kh-tag-accent">将填入</span>
                  <span>{total} 条隐患</span>
                  <span className="kh-tag">整改期限已关联</span>
                  <span>{summary.filledDeadline}</span>
                  <span className="kh-tag">未关联</span>
                  <span className={summary.missingDeadline > 0 ? 'kh-warn' : ''}>
                    {summary.missingDeadline}
                  </span>
                </div>
                <DataTable
                  columns={previewCols}
                  rows={previewRows}
                  rowKey={(r) => String(r.id)}
                  pageSize={50}
                  emptyText="没有要填入的记录"
                />
                {summary.excludedDepts.length > 0 ? (
                  <>
                    <div className="kh-note">
                      下面这些记录的整改部门不在我负责的范围里，<b>整条已剔除</b>：
                    </div>
                    <ul className="kh-dept-list">
                      {summary.excludedDepts.map((d) => (
                        <li key={d.name}>
                          <span className="kh-dept-name">{d.name}</span>
                          <span className="kh-dept-count">{d.count} 条</span>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : null}
              </div>
            ) : null}

            {summary ? (
              <div className="kh-statrow">
                <StatsPreview title="第 3 页：按整改责任人" groups={summary.page2} />
                <StatsPreview title="第 4 页：按整改部门" groups={summary.page3} />
              </div>
            ) : null}
          </div>
        ) : null}

        {/* ------------------------------------------------ 第 3 步：生成 */}
        {step === 2 ? (
          <div className="kh-step">
            <div className="kh-card">
              <div className="kh-card-title">底稿</div>
              {tplInfo ? (
                <div className="kh-card-row">
                  <span className={`kh-tag ${tplInfo.builtIn ? '' : 'kh-tag-accent'}`}>
                    {tplInfo.builtIn ? '内置底稿' : '已选'}
                  </span>
                  <span className="kh-file selectable">{tplInfo.path}</span>
                </div>
              ) : (
                <div className="kh-note">底稿还没读出来。</div>
              )}
              <div className="kh-hint">
                一次生成整份 4 页，另存为新文件；底稿原件不会被改。
              </div>
              <div className="kh-actions">
                <button type="button" className="btn btn-default" disabled={busy} onClick={pickTemplate}>
                  {tplInfo?.builtIn ? '换一份底稿' : '再换一份'}
                </button>
                {tplInfo && !tplInfo.builtIn ? (
                  <button type="button" className="btn btn-default" disabled={busy} onClick={useBuiltIn}>
                    用内置底稿
                  </button>
                ) : null}
              </div>
            </div>

            <div className="kh-card">
              <div className="kh-card-title">生成</div>
              <div className="kh-card-row">
                <span className="kh-tag">将生成 4 页</span>
                <span>
                  第 1 页 待整改 {supSummary?.pending ?? 0} 条、超期 {supSummary?.overdue ?? 0} 条
                  {cleanTotals
                    ? `（手填总数 ${cleanTotals.total} → 已整改 ${cleanTotals.rectified} / ${cleanTotals.rate}）`
                    : ''}
                  ；第 2 页 {total} 条隐患；第 3 页 {summary?.page2.length ?? 0} 个责任人、第 4 页{' '}
                  {summary?.page3.length ?? 0} 个部门
                </span>
              </div>
              <div className="kh-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy || !ledgerFile || !keyFile || !tplInfo || !supSlide || !cleanTotals}
                  onClick={() => doGenerate(null)}
                >
                  {busy ? '正在生成…' : '生成 PPT'}
                </button>
                <span className="kh-hint">
                  {missing.length > 0 ? `还缺：${missing.join('、')}` : '生成时会弹出另存对话框，选好位置就行。'}
                </span>
              </div>

              <div className="kh-actions kh-actions-sub">
                <button
                  type="button"
                  className="btn btn-default"
                  disabled={busy || !summary || total === 0}
                  onClick={doExportStats}
                >
                  另外导出统计表 Excel
                </button>
                <span className="kh-hint">
                  按「整改部门」和「整改责任人」两张表，和 PPT 第 3、4 页同一份计算。
                </span>
              </div>

              {statsMsg ? (
                <div className={statsMsg.kind === 'ok' ? 'kh-ok' : 'kh-error'}>{statsMsg.text}</div>
              ) : null}
            </div>

            {result?.ok ? (
              <div className="kh-card">
                <div className="kh-card-title kh-ok">✓ 生成完成</div>
                <div className="kh-card-row">
                  <span className="kh-file selectable">{result.output}</span>
                </div>
                <ul className="kh-report">
                  {(result.pages ?? []).map((p) => (
                    <li key={p.slide}>
                      第 {p.slide} 页：
                      {p.ok
                        ? [
                            p.tableRows !== undefined ? `表格 ${p.tableRows} 行` : '',
                            p.chartPoints !== undefined ? `图表 ${p.chartPoints} 个数据点` : '',
                            p.numbers !== undefined ? `数字 ${p.numbers} 个` : '',
                            p.reason ?? ''
                          ]
                            .filter(Boolean)
                            .join('，') || '已更新'
                        : (p.reason ?? '这一页没处理成功')}
                    </li>
                  ))}
                </ul>
                <div className="kh-actions">
                  <button
                    type="button"
                    className="btn btn-default"
                    onClick={() => outputPath && void window.api.ppt.revealOutput(outputPath)}
                  >
                    打开所在文件夹
                  </button>
                </div>
              </div>
            ) : null}

            {result && !result.ok && !locked && !noSidecar ? (
              <div className="kh-error kh-error-block">生成失败：{result.error ?? '没有说明原因'}</div>
            ) : null}
          </div>
        ) : null}
      </Wizard>
    </div>
  )
}

/**
 * 一张分组预览表。
 *
 * 用的是原来「统计表生成」那页的样式类（se-preview 系列），那个页面合并进来之后
 * 这里就是它们的唯一用处了，样式跟着搬到 ClosedLoopStats.css。
 */
function StatsPreview({ title, groups }: { title: string; groups: PptGroup[] }): ReactNode {
  const total = groups.reduce((n, g) => n + g.count, 0)
  return (
    <div className="se-preview">
      <div className="se-preview-head">
        <span className="se-preview-title">{title}</span>
        <span className="se-hint">
          {groups.length} 组，合计 {total} 条
        </span>
      </div>
      {groups.length === 0 ? (
        <div className="se-empty">没有可统计的数据</div>
      ) : (
        <DataTable
          columns={[
            { key: 'name', title: '名称', width: 240 },
            { key: 'count', title: '数量', width: 100, align: 'right' }
          ]}
          rows={groups}
          rowKey={(r) => r.name}
          pageSize={20}
          emptyText="没有可统计的数据"
        />
      )}
    </div>
  )
}
