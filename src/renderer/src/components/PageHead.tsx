import type React from 'react'

interface Props {
  title: string
  desc?: string
  /** 标题行右侧的操作按钮 */
  actions?: React.ReactNode
}

export default function PageHead({ title, desc, actions }: Props): React.ReactElement {
  return (
    <div className="page-head">
      <div className="page-head-row">
        <h1 className="page-title">{title}</h1>
        {actions ? <div className="page-head-actions">{actions}</div> : null}
      </div>
      {desc ? <p className="page-desc">{desc}</p> : null}
    </div>
  )
}
