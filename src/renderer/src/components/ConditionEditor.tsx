import { useEffect, useState, type ReactNode } from 'react'
import type { Condition, ConditionKind, NumberOp, ScopeField } from '@shared/filter'
import { CONDITION_KINDS, SCOPE_FIELDS, conditionKindMeta } from '@shared/filter'
import { DATE_TOKENS } from '@shared/values'
import './ConditionEditor.css'

/** 可选的列。ref 是列引用（role:xxx 或 raw:表头），header 是它当前对应的 Excel 列名 */
export interface ColumnOption {
  ref: string
  label: string
  header: string
}

interface Props {
  condition: Condition
  options: ColumnOption[]
  canRemove: boolean
  onChange: (next: Condition) => void
  onRemove: () => void
  /** 取某列实际出现过的值，给「值多选」用 */
  loadValues: (header: string) => Promise<string[]>
  /**
   * 某份范围名单是不是空的。
   * 空名单会让这个条件一条都匹配不到，界面上必须说清楚，
   * 否则用户只会看到「筛出来 0 条」却不知道为什么。
   */
  isScopeEmpty?: (field: ScopeField) => boolean
}

const NUMBER_OPS: { value: NumberOp; label: string }[] = [
  { value: '>', label: '大于' },
  { value: '>=', label: '大于等于' },
  { value: '<', label: '小于' },
  { value: '<=', label: '小于等于' },
  { value: '=', label: '等于' },
  { value: '!=', label: '不等于' }
]

/** 会用 value 字段的条件类型 */
const KINDS_USING_VALUE = new Set<ConditionKind>([
  'equals',
  'notEquals',
  'contains',
  'notContains',
  'numberCompare'
])

/** 换条件类型时把上一个类型用不到的值清掉，免得留下互相矛盾的残留 */
function clearValues(c: Condition, kind: ConditionKind): Condition {
  const next: Condition = { ...c, kind }

  if (kind === 'numberCompare') {
    if (!next.numberOp) next.numberOp = '>'
  } else {
    delete next.numberOp
  }

  if (kind !== 'dateRange') {
    delete next.dateFrom
    delete next.dateTo
  }
  if (kind !== 'pickValues') delete next.picked
  if (kind === 'inScope') {
    if (!next.scopeField) next.scopeField = 'rectifyDepts'
  } else {
    delete next.scopeField
  }
  if (!KINDS_USING_VALUE.has(kind)) delete next.value

  return next
}

export default function ConditionEditor({
  condition,
  options,
  canRemove,
  onChange,
  onRemove,
  loadValues,
  isScopeEmpty
}: Props): ReactNode {
  const meta = conditionKindMeta(condition.kind)
  const option = options.find((o) => o.ref === condition.column)
  const [values, setValues] = useState<string[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [valueSearch, setValueSearch] = useState('')

  const scopeField = condition.scopeField ?? 'rectifyDepts'
  const scopeWarn = condition.kind === 'inScope' && (isScopeEmpty?.(scopeField) ?? false)

  // 只有「值多选」需要把候选值拉过来
  useEffect(() => {
    if (condition.kind !== 'pickValues' || !option) {
      setValues(null)
      return
    }
    let alive = true
    setLoading(true)
    void loadValues(option.header)
      .then((list) => {
        if (alive) setValues(list)
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [condition.kind, option, loadValues])

  const picked = condition.picked ?? []
  const filtered = values
    ? values.filter((v) => (valueSearch ? v.toLowerCase().includes(valueSearch.toLowerCase()) : true))
    : []

  return (
    <div className="cond">
      <div className="cond-row">
        <select
          className="select cond-col"
          value={condition.column}
          onChange={(e) => onChange({ ...condition, column: e.target.value })}
        >
          <option value="">（请选择列）</option>
          {options.map((o) => (
            <option key={o.ref} value={o.ref}>
              {o.label}
            </option>
          ))}
        </select>

        <select
          className="select cond-kind"
          value={condition.kind}
          onChange={(e) => onChange(clearValues(condition, e.target.value as ConditionKind))}
        >
          {CONDITION_KINDS.map((k) => (
            <option key={k.kind} value={k.kind}>
              {k.label}
            </option>
          ))}
        </select>

        {meta.input === 'text' ? (
          <input
            className="input cond-value"
            value={condition.value ?? ''}
            placeholder="输入要比对的内容"
            onChange={(e) => onChange({ ...condition, value: e.target.value })}
          />
        ) : null}

        {meta.input === 'number' ? (
          <span className="cond-num">
            <select
              className="select cond-op"
              value={condition.numberOp ?? '>'}
              onChange={(e) => onChange({ ...condition, numberOp: e.target.value as NumberOp })}
            >
              {NUMBER_OPS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
            <input
              className="input cond-value"
              value={condition.value ?? ''}
              placeholder="数字"
              onChange={(e) => onChange({ ...condition, value: e.target.value })}
            />
          </span>
        ) : null}

        {meta.input === 'scope' ? (
          <select
            className="select cond-value"
            value={condition.scopeField ?? 'rectifyDepts'}
            onChange={(e) =>
              onChange({ ...condition, scopeField: e.target.value as ScopeField })
            }
          >
            {SCOPE_FIELDS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        ) : null}

        {meta.input === 'dateRange' ? (
          <span className="cond-dates">
            <DateField
              label="从"
              value={condition.dateFrom ?? ''}
              onChange={(v) => onChange({ ...condition, dateFrom: v || undefined })}
            />
            <DateField
              label="到"
              value={condition.dateTo ?? ''}
              onChange={(v) => onChange({ ...condition, dateTo: v || undefined })}
            />
          </span>
        ) : null}

        {meta.input === 'none' ? <span className="cond-hint">{meta.hint}</span> : null}

        <button
          type="button"
          className="btn btn-default btn-sm cond-remove"
          disabled={!canRemove}
          title={canRemove ? '删除这个条件' : '至少要留一个条件'}
          onClick={onRemove}
        >
          删除
        </button>
      </div>

      <div className="cond-hint-line">{meta.hint}</div>

      {scopeWarn ? (
        <div className="cond-warn">
          设置中心里「{SCOPE_FIELDS.find((s) => s.value === scopeField)?.label}
          」还是空的，这个条件会一条都匹配不到。去「设置中心 → 我负责的范围」里登记，
          或者改用「我负责的整改部门」。
        </div>
      ) : null}

      {condition.kind === 'pickValues' ? (
        <div className="cond-picked">
          {loading ? (
            <span className="cond-hint">正在读取这一列的值…</span>
          ) : !values ? (
            <span className="cond-hint">请先选择一列</span>
          ) : values.length === 0 ? (
            <span className="cond-hint">这一列在启用的工作表里没有值</span>
          ) : (
            <>
              <div className="cond-picked-head">
                <input
                  className="input cond-picked-search"
                  placeholder="搜索值"
                  value={valueSearch}
                  onChange={(e) => setValueSearch(e.target.value)}
                />
                <button
                  type="button"
                  className="btn btn-default btn-sm"
                  onClick={() => onChange({ ...condition, picked: [...values] })}
                >
                  全选
                </button>
                <button
                  type="button"
                  className="btn btn-default btn-sm"
                  onClick={() => onChange({ ...condition, picked: [] })}
                >
                  清空
                </button>
                <span className="cond-hint">
                  共 {values.length} 个值，已选 {picked.length} 个
                </span>
              </div>
              <div className="cond-picked-list scroll-thin">
                {filtered.map((v) => {
                  const on = picked.includes(v)
                  return (
                    <label key={v} className={`cond-picked-item${on ? ' is-on' : ''}`}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() =>
                          onChange({
                            ...condition,
                            picked: on ? picked.filter((x) => x !== v) : [...picked, v]
                          })
                        }
                      />
                      <span className="cond-picked-text">{v === '' ? '（空白）' : v}</span>
                    </label>
                  )
                })}
              </div>
              {/* 值多选有个反直觉的点：被搜索框藏起来的项，勾选状态仍然保留，
                  所以要说一句，免得用户以为搜索等于筛选了勾选 */}
              <div className="cond-hint-line">
                搜索只影响列表显示哪些值，已经勾中的值不会因为被搜索藏起来而取消。
                一个都不勾等于把这一列全部排除。
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}

/** 日期输入：可以直接填日期，也可以选「今天/下周一」这类相对日期 */
function DateField({
  label,
  value,
  onChange
}: {
  label: string
  value: string
  onChange: (v: string) => void
}): ReactNode {
  const isToken = value.startsWith('@')
  return (
    <span className="cond-date">
      <span className="cond-date-label">{label}</span>
      <input
        className="input cond-date-input"
        type={isToken || !value ? 'text' : 'date'}
        value={value}
        placeholder="2026-09-21"
        onChange={(e) => onChange(e.target.value)}
      />
      <select
        className="select cond-date-token"
        value={isToken ? value : ''}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="">具体日期</option>
        {DATE_TOKENS.map((t) => (
          <option key={t.token} value={t.token}>
            {t.label}
          </option>
        ))}
      </select>
    </span>
  )
}
