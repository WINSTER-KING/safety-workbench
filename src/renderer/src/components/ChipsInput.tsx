import { useState, type ReactNode } from 'react'
import './ChipsInput.css'

interface Props {
  values: string[]
  onChange: (next: string[]) => void
  placeholder?: string
  /** 每项前缀，比如「责任部门」不需要，但序号类需要 */
  emptyHint?: string
  /**
   * 视觉分量。
   *   'accent'（默认）—— 真正决定筛选/统计口径的那一组，用主色
   *   'muted'         —— 可留空、平时用不到的，用中性灰
   * 「我负责的范围」里责任部门和整改部门并排摆着，样式一样的话根本看不出
   * 哪个在起作用。用颜色把这层意思说出来，比加一行说明文字管用。
   */
  tone?: 'accent' | 'muted'
}

/**
 * 一组可增删的文本项。
 * 用回车或点「添加」确认；重复项直接忽略，避免同一个部门出现两次。
 */
export default function ChipsInput({
  values,
  onChange,
  placeholder = '输入后按回车添加',
  emptyHint,
  tone = 'accent'
}: Props): ReactNode {
  const [draft, setDraft] = useState('')

  const commit = (): void => {
    const v = draft.trim()
    if (!v) return
    if (values.includes(v)) {
      setDraft('')
      return
    }
    onChange([...values, v])
    setDraft('')
  }

  return (
    <div className={`chips is-${tone}`}>
      <div className="chips-list">
        {values.length === 0 ? (
          <span className="chips-empty">{emptyHint ?? '还没有添加任何一项'}</span>
        ) : (
          values.map((v) => (
            <span key={v} className="chip">
              <span className="chip-text">{v}</span>
              <button
                type="button"
                className="chip-remove"
                title={`删除「${v}」`}
                aria-label={`删除「${v}」`}
                onClick={() => onChange(values.filter((x) => x !== v))}
              >
                ×
              </button>
            </span>
          ))
        )}
      </div>

      <div className="chips-add">
        <input
          className="input"
          value={draft}
          placeholder={placeholder}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            }
          }}
        />
        <button type="button" className="btn btn-default btn-sm" onClick={commit}>
          添加
        </button>
      </div>
    </div>
  )
}
