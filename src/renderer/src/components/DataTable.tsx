import { useMemo, useState, type ReactNode } from 'react'
import './DataTable.css'

export interface TableColumn<T> {
  key: string
  title: string
  width?: number
  align?: 'left' | 'right' | 'center'
  /** 默认 true */
  sortable?: boolean
  render?: (row: T, index: number) => ReactNode
  /** 排序取值。不提供则取 row[key]。 */
  sortValue?: (row: T) => unknown
}

export type SortOrder = 'asc' | 'desc'

/**
 * 外部接管模式。
 * 一万行数据在主进程内存里，排序分页都在那边做，渲染进程只拿当前页，
 * 免得每次点列头都通过 IPC 搬几兆数据。
 */
export interface ManualControl {
  total: number
  page: number
  pageSize: number
  sortKey: string | null
  sortOrder: SortOrder
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  onSortChange: (key: string, order: SortOrder | null) => void
}

interface Props<T> {
  columns: TableColumn<T>[]
  rows: T[]
  rowKey: (row: T, index: number) => string
  /** 自动模式下的每页条数 */
  pageSize?: number
  emptyText?: string
  rowClassName?: (row: T) => string | undefined
  /** 传了就走外部接管模式 */
  manual?: ManualControl
}

const PAGE_SIZES = [50, 100, 200, 500]

/**
 * 排序比较：数字按数值、日期按时间、其余按中文字符串。
 * 空值一律排在最后，不论升降序——否则升序时空值会霸占表头下方的位置，
 * 而那一屏恰恰是最该看的地方。
 */
function compare(a: unknown, b: unknown, order: SortOrder): number {
  const aEmpty = a === null || a === undefined || a === ''
  const bEmpty = b === null || b === undefined || b === ''
  if (aEmpty && bEmpty) return 0
  if (aEmpty) return 1
  if (bEmpty) return -1

  let base: number
  if (typeof a === 'number' && typeof b === 'number') {
    base = a - b
  } else if (a instanceof Date && b instanceof Date) {
    base = a.getTime() - b.getTime()
  } else {
    const an = Number(a)
    const bn = Number(b)
    if (!Number.isNaN(an) && !Number.isNaN(bn) && String(a).trim() !== '' && String(b).trim() !== '') {
      base = an - bn
    } else {
      // numeric:true 让「序号2」排在「序号10」前面
      base = String(a).localeCompare(String(b), 'zh-CN', { numeric: true })
    }
  }
  return order === 'asc' ? base : -base
}

export default function DataTable<T>({
  columns,
  rows,
  rowKey,
  pageSize: initialPageSize = 200,
  emptyText = '暂无数据',
  rowClassName,
  manual
}: Props<T>): React.ReactElement {
  const [localSortKey, setLocalSortKey] = useState<string | null>(null)
  const [localSortOrder, setLocalSortOrder] = useState<SortOrder>('asc')
  const [localPage, setLocalPage] = useState(1)
  const [localPageSize, setLocalPageSize] = useState(initialPageSize)

  const sorted = useMemo(() => {
    if (manual || !localSortKey) return rows
    const col = columns.find((c) => c.key === localSortKey)
    if (!col) return rows
    const get = (row: T): unknown =>
      col.sortValue ? col.sortValue(row) : (row as Record<string, unknown>)[col.key]
    // 复制一份再排序，不动调用方传进来的数组
    return [...rows].sort((a, b) => compare(get(a), get(b), localSortOrder))
  }, [rows, columns, localSortKey, localSortOrder, manual])

  const page = manual ? manual.page : localPage
  const pageSize = manual ? manual.pageSize : localPageSize
  const sortKey = manual ? manual.sortKey : localSortKey
  const sortOrder = manual ? manual.sortOrder : localSortOrder
  const total = manual ? manual.total : sorted.length
  const totalPages = Math.max(1, Math.ceil(total / pageSize))
  // 数据变少时把页码夹回有效范围，避免停在空白页
  const safePage = Math.min(page, totalPages)

  const pageRows = useMemo(() => {
    if (manual) return rows
    const start = (safePage - 1) * pageSize
    return sorted.slice(start, start + pageSize)
  }, [manual, rows, sorted, safePage, pageSize])

  const startIndex = (safePage - 1) * pageSize

  const handleSort = (col: TableColumn<T>): void => {
    if (col.sortable === false) return
    let nextKey: string | null = col.key
    let nextOrder: SortOrder = 'asc'
    if (sortKey === col.key) {
      if (sortOrder === 'asc') {
        nextOrder = 'desc'
      } else {
        // 第三次点击取消排序，回到原始顺序
        nextKey = null
      }
    }
    if (manual) {
      if (nextKey === null) manual.onSortChange(col.key, null)
      else manual.onSortChange(nextKey, nextOrder)
      manual.onPageChange(1)
    } else {
      setLocalSortKey(nextKey)
      setLocalSortOrder(nextOrder)
      setLocalPage(1)
    }
  }

  const goPage = (n: number): void => {
    const clamped = Math.min(Math.max(1, n), totalPages)
    if (manual) manual.onPageChange(clamped)
    else setLocalPage(clamped)
  }

  const changePageSize = (n: number): void => {
    if (manual) {
      manual.onPageSizeChange(n)
      manual.onPageChange(1)
    } else {
      setLocalPageSize(n)
      setLocalPage(1)
    }
  }

  return (
    <div className="dtable">
      <div className="dtable-scroll scroll-thin">
        <table className="dtable-table">
          <colgroup>
            {columns.map((c) => (
              <col key={c.key} style={c.width ? { width: c.width } : undefined} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((c) => {
                const active = sortKey === c.key
                const sortable = c.sortable !== false
                return (
                  <th
                    key={c.key}
                    className={[
                      sortable ? 'is-sortable' : '',
                      active ? 'is-sorted' : '',
                      `ta-${c.align ?? 'left'}`
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => handleSort(c)}
                    title={sortable ? '点击切换排序' : undefined}
                  >
                    <span className="dtable-th">
                      <span className="dtable-th-text">{c.title}</span>
                      {active ? (
                        <span className="dtable-sort-icon">{sortOrder === 'asc' ? '↑' : '↓'}</span>
                      ) : null}
                    </span>
                  </th>
                )
              })}
            </tr>
          </thead>
          <tbody>
            {pageRows.length === 0 ? (
              <tr>
                <td className="dtable-empty" colSpan={columns.length}>
                  {emptyText}
                </td>
              </tr>
            ) : (
              pageRows.map((row, i) => (
                <tr key={rowKey(row, startIndex + i)} className={rowClassName?.(row)}>
                  {columns.map((c) => (
                    <td key={c.key} className={`ta-${c.align ?? 'left'} selectable`}>
                      {c.render
                        ? c.render(row, startIndex + i)
                        : String((row as Record<string, unknown>)[c.key] ?? '')}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="dtable-foot">
        <span className="dtable-count">
          共 <b>{total}</b> 条
          {total > 0 ? `，第 ${safePage} / ${totalPages} 页` : ''}
        </span>

        <div className="dtable-pager">
          <label className="dtable-pagesize">
            每页
            <select
              className="select"
              value={pageSize}
              onChange={(e) => changePageSize(Number(e.target.value))}
            >
              {PAGE_SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
            条
          </label>

          <button
            type="button"
            className="btn btn-default btn-sm"
            disabled={safePage <= 1}
            onClick={() => goPage(1)}
          >
            首页
          </button>
          <button
            type="button"
            className="btn btn-default btn-sm"
            disabled={safePage <= 1}
            onClick={() => goPage(safePage - 1)}
          >
            上一页
          </button>
          <span className="dtable-page-input">
            <input
              className="input"
              type="number"
              min={1}
              max={totalPages}
              value={safePage}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (Number.isFinite(n)) goPage(n)
              }}
            />
          </span>
          <button
            type="button"
            className="btn btn-default btn-sm"
            disabled={safePage >= totalPages}
            onClick={() => goPage(safePage + 1)}
          >
            下一页
          </button>
          <button
            type="button"
            className="btn btn-default btn-sm"
            disabled={safePage >= totalPages}
            onClick={() => goPage(totalPages)}
          >
            末页
          </button>
        </div>
      </div>
    </div>
  )
}
