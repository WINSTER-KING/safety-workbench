import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Kpi, TodoHomeData, TodoItem } from '@shared/todo'
import { readableError } from '@shared/errors'
import type { NavKey } from '../components/SideNav'
import type { TableColumn } from '../components/DataTable'
import DataTable from '../components/DataTable'
import PageHead from '../components/PageHead'
import './TodoHome.css'

/**
 * 「待办」首页。
 *
 * 一屏回答三个问题：**今天该盯哪几条**（超期分级的清单）、
 * **活儿卡在哪一环**（闭环漏斗）、**比上期好了还是差了**（关键指标）。
 *
 * 数据全部来自「隐患筛选」导出的两份文件加历史存档，
 * 判据和提醒中心共用同一套（见 main/todo/build.ts）。
 */

interface Props {
  onNavigate?: (key: NavKey) => void
}

/** 紧急度 → 界面上那一小块标签 */
function levelLabel(daysLeft: number): { text: string; cls: string } {
  if (daysLeft < 0) return { text: `超期 ${-daysLeft} 天`, cls: 'tag tag-danger' }
  if (daysLeft === 0) return { text: '今天到期', cls: 'tag tag-warn' }
  return { text: `还有 ${daysLeft} 天`, cls: 'tag' }
}

function dateText(iso: string | null): string {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const p = (n: number): string => String(n).padStart(2, '0')
  // 整改期限是"日历日期"，按 UTC 取（见 shared/values.ts 的约定）
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

export default function TodoHome({ onNavigate }: Props): ReactNode {
  const [data, setData] = useState<TodoHomeData | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const refresh = useCallback(async (): Promise<void> => {
    setBusy(true)
    setErr(null)
    try {
      setData(await window.api.todo.home())
    } catch (e) {
      setErr(readableError(e))
    } finally {
      setBusy(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  // 数据源或配置变了要重算：换了范围方案、重新导出了隐患清单，
  // 这一页的数字全都跟着变
  useEffect(() => {
    const offData = window.api.data.onChanged(() => void refresh())
    const offCfg = window.api.config.onChanged(() => void refresh())
    return () => {
      offData()
      offCfg()
    }
  }, [refresh])

  const todoCols = useMemo<TableColumn<TodoItem>[]>(
    () => [
      {
        key: 'level',
        title: '紧急度',
        width: 116,
        sortable: false,
        render: (r) => {
          const l = levelLabel(r.daysLeft)
          return <span className={l.cls}>{l.text}</span>
        }
      },
      { key: 'title', title: '隐患描述', width: 420, render: (r) => r.title },
      { key: 'dept', title: '整改部门', width: 150, render: (r) => r.dept },
      {
        key: 'deadline',
        title: '整改期限',
        width: 110,
        sortValue: (r) => r.daysLeft,
        render: (r) => dateText(r.deadline)
      }
    ],
    []
  )

  if (!data && busy) {
    return (
      <div className="page p5">
        <PageHead title="待办" />
        <div className="empty-state">正在读取数据…</div>
      </div>
    )
  }

  if (err) {
    return (
      <div className="page p5">
        <PageHead title="待办" />
        <div className="th-error">{err}</div>
      </div>
    )
  }

  // 数据还没到位。分开说清楚是"模块一没导"还是"台账没导"——
  // 两种情况要做的事不一样
  if (!data || data.problem) {
    const blocker = data?.problem ?? '还没有数据。'
    return (
      <div className="page p5">
        <PageHead title="待办" desc="今天该盯哪几条、活儿卡在哪一环、比上期好了还是差了。" />
        <div className="empty-state">
          <span className="empty-title">还没有可统计的数据</span>
          <span className="empty-hint">{blocker}</span>
          <div className="th-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => onNavigate?.('filter')}
            >
              去隐患筛选导出 →
            </button>
          </div>
        </div>
      </div>
    )
  }

  const maxLevel = Math.max(1, ...data.levels.map((l) => l.count))
  const maxFunnel = Math.max(1, ...data.funnel.map((f) => f.count))

  return (
    <div className="page p5">
      <PageHead
        title="待办"
        desc="今天该盯哪几条、活儿卡在哪一环、比上期好了还是差了。数据来自「隐患筛选」导出的文件。"
        actions={
          <button type="button" className="btn btn-default" disabled={busy} onClick={() => void refresh()}>
            {busy ? '正在刷新…' : '刷新'}
          </button>
        }
      />

      {/* 数据来源写在明面上：数字是怎么来的必须看得见，否则用户没法判断全不全 */}
      <div className="th-source">
        <span className="th-source-label">数据来自：</span>
        <span className="tag tag-accent">{data.sourceFile}</span>
        <span className="tag">{data.ledgerFile || '（没有台账）'}</span>
        {data.archiveNote ? <span className="th-dim">{data.archiveNote}</span> : null}
      </div>

      {/* ------------------------------------------------ 关键指标 */}
      <div className="th-kpi-row">
        {data.kpis.map((k) => (
          <KpiCard key={k.key} kpi={k} />
        ))}
      </div>

      {/* ------------------------------------------------ 超期分级 */}
      <div className="th-card">
        <div className="th-card-title">按紧急度分</div>
        <ul className="th-levels">
          {data.levels.map((l) => (
            <li key={l.name}>
              <span className="th-level-name">{l.name}</span>
              <span className="th-bar">
                <span
                  className={`th-bar-fill${l.name.includes('超期') ? ' is-bad' : ''}`}
                  style={{ width: `${(l.count / maxLevel) * 100}%` }}
                />
              </span>
              <span className="th-level-count">{l.count}</span>
            </li>
          ))}
        </ul>
      </div>

      {/* ------------------------------------------------ 闭环漏斗 */}
      <div className="th-card">
        <div className="th-card-title">闭环漏斗（我负责的全部隐患）</div>
        {data.funnel.length === 0 ? (
          <div className="th-dim">台账里没有可统计的状态列。去设置中心确认「问题状态」映射的是哪一列。</div>
        ) : (
          <ul className="th-levels">
            {data.funnel.map((f) => (
              <li key={f.name}>
                <span className="th-level-name">{f.name}</span>
                <span className="th-bar">
                  <span className="th-bar-fill" style={{ width: `${(f.count / maxFunnel) * 100}%` }} />
                </span>
                <span className="th-level-count">{f.count}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* ------------------------------------------------ 待办清单 */}
      <div className="th-card">
        <div className="th-card-title">
          待办清单
          <span className="th-dim">　共 {data.todos.length} 条，最急的排前面</span>
        </div>
        <DataTable
          columns={todoCols}
          rows={data.todos}
          rowKey={(r) => r.key}
          pageSize={50}
          emptyText="没有待办的隐患"
          rowClassName={(r) => (r.daysLeft < 0 ? 'th-row-overdue' : undefined)}
        />
      </div>
    </div>
  )
}

/** 一个指标卡。变化量只在与上期可比时才显示——没有历史时**留空**，不拿 0 冒充 */
function KpiCard({ kpi }: { kpi: Kpi }): ReactNode {
  const improved =
    kpi.delta === null || kpi.delta === 0
      ? null
      : kpi.betterWhen === 'none'
        ? null
        : kpi.betterWhen === 'lower'
          ? kpi.delta < 0
          : kpi.delta > 0

  return (
    <div className="th-kpi">
      <div className="th-kpi-value">{kpi.display}</div>
      <div className="th-kpi-label">{kpi.label}</div>
      {kpi.delta !== null && kpi.delta !== 0 ? (
        <div className={`th-kpi-delta${improved === true ? ' is-good' : improved === false ? ' is-bad' : ''}`}>
          {kpi.delta > 0 ? '↑' : '↓'} {Math.abs(kpi.delta).toFixed(kpi.delta % 1 === 0 ? 0 : 1)}
          {kpi.display.includes('%') ? ' 个百分点' : ''}
        </div>
      ) : null}
    </div>
  )
}
