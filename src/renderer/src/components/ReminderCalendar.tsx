import { useMemo, useState, type ReactNode } from 'react'
import type { ReminderRow } from '@shared/reminder'
import './ReminderCalendar.css'

/**
 * 提醒日历。
 *
 * 按月铺一张日历，每个格子上标出那天有几条隐患到期，点某天看当天清单。
 * 数据直接来自提醒中心已经拿到的那份 `rows`，不新建数据源——
 * 日历只是换个角度看同一批数据。
 *
 * **日期一律按 UTC 取。** `anchor` 是「整改期限」，在数据里是"日历日期"
 * （ExcelJS 读出来是 UTC 午夜），不是某个时间点。用本地 getter 取的话，
 * 换个时区就整体差一天——这个项目从一开始就定了走 UTC（见 shared/values.ts）。
 * 而 `nextFireAt` 那种是真正的"时间点"，才该按本地显示，两者不能混。
 */

/**
 * 取"日历上的那一天"，一律按 UTC。
 *
 * 注意 `anchor` 经过 IPC 传过来实际是 **Date 对象**（结构化克隆会保留 Date），
 * 尽管类型上写的是 string——所以这里两种都得吃，不能直接 slice。
 */
function dayKey(v: string | Date | null): string | null {
  if (!v) return null
  const d = v instanceof Date ? v : new Date(v)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/** 某个月的格子：从周一开始，补齐前后让每行满 7 格 */
function monthGrid(year: number, month0: number): { key: string; day: number; inMonth: boolean }[] {
  const first = new Date(Date.UTC(year, month0, 1))
  // getUTCDay: 0=周日。这里要周一打头，所以周日算第 7 天
  const lead = (first.getUTCDay() + 6) % 7
  const cells: { key: string; day: number; inMonth: boolean }[] = []
  for (let i = 0; i < 42; i++) {
    const d = new Date(Date.UTC(year, month0, 1 - lead + i))
    cells.push({
      key: `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`,
      day: d.getUTCDate(),
      inMonth: d.getUTCMonth() === month0 && d.getUTCFullYear() === year
    })
  }
  return cells
}

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日']

interface Props {
  rows: ReminderRow[]
}

export default function ReminderCalendar({ rows }: Props): ReactNode {
  const todayKey = useMemo(() => {
    const d = new Date()
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
  }, [])

  const [cursor, setCursor] = useState(() => {
    const d = new Date()
    return { year: d.getUTCFullYear(), month0: d.getUTCMonth() }
  })
  const [selected, setSelected] = useState<string | null>(null)

  /** 整改期限 → 那一天的隐患 */
  const byDay = useMemo(() => {
    const m = new Map<string, ReminderRow[]>()
    for (const r of rows) {
      const k = dayKey(r.anchor)
      if (!k) continue
      const list = m.get(k)
      if (list) list.push(r)
      else m.set(k, [r])
    }
    return m
  }, [rows])

  const cells = useMemo(() => monthGrid(cursor.year, cursor.month0), [cursor])
  const selectedRows = selected ? (byDay.get(selected) ?? []) : []

  const shift = (delta: number): void => {
    const d = new Date(Date.UTC(cursor.year, cursor.month0 + delta, 1))
    setCursor({ year: d.getUTCFullYear(), month0: d.getUTCMonth() })
    setSelected(null)
  }

  const goToday = (): void => {
    const d = new Date()
    setCursor({ year: d.getUTCFullYear(), month0: d.getUTCMonth() })
    setSelected(todayKey)
  }

  return (
    <div className="rc-cal">
      <div className="rc-cal-bar">
        <button type="button" className="btn btn-default btn-sm" onClick={() => shift(-1)}>
          ← 上个月
        </button>
        <span className="rc-cal-title">
          {cursor.year} 年 {cursor.month0 + 1} 月
        </span>
        <button type="button" className="btn btn-default btn-sm" onClick={() => shift(1)}>
          下个月 →
        </button>
        <button type="button" className="btn btn-default btn-sm" onClick={goToday}>
          回到今天
        </button>
        <span className="rc-cal-legend">
          <span className="rc-cal-dot is-over" />
          有已逾期
          <span className="rc-cal-dot is-due" />
          有到期
        </span>
      </div>

      <div className="rc-cal-grid">
        {WEEKDAYS.map((w) => (
          <div key={w} className="rc-cal-wd">
            {w}
          </div>
        ))}

        {cells.map((c) => {
          const list = byDay.get(c.key) ?? []
          const overdue = list.filter((r) => r.daysLeft < 0 && !r.handled).length
          const cls = [
            'rc-cal-day',
            c.inMonth ? '' : 'is-out',
            c.key === todayKey ? 'is-today' : '',
            c.key === selected ? 'is-picked' : '',
            list.length > 0 ? 'has-items' : '',
            overdue > 0 ? 'has-overdue' : ''
          ]
            .filter(Boolean)
            .join(' ')
          return (
            <button
              type="button"
              key={c.key}
              className={cls}
              onClick={() => setSelected(c.key === selected ? null : c.key)}
              title={list.length ? `${list.length} 条到期` : undefined}
            >
              <span className="rc-cal-num">{c.day}</span>
              {list.length > 0 ? <span className="rc-cal-count">{list.length}</span> : null}
            </button>
          )
        })}
      </div>

      {selected ? (
        <div className="rc-cal-detail">
          <div className="rc-cal-detail-head">
            <span className="rc-cal-detail-day">{selected}</span>
            <span className="rc-cal-detail-sum">
              {selectedRows.length > 0 ? `${selectedRows.length} 条到期` : '这天没有到期的隐患'}
            </span>
          </div>
          {selectedRows.length > 0 ? (
            <ul className="rc-cal-list">
              {selectedRows.map((r) => (
                <li key={r.key} className={r.daysLeft < 0 && !r.handled ? 'is-over' : ''}>
                  <span className={`rc-cal-tag${r.handled ? ' is-done' : r.daysLeft < 0 ? ' is-over' : ''}`}>
                    {r.handled ? '已处理' : r.daysLeft < 0 ? `逾期 ${-r.daysLeft} 天` : r.daysLeft === 0 ? '今天' : `还有 ${r.daysLeft} 天`}
                  </span>
                  <span className="rc-cal-item-title">{r.title}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
