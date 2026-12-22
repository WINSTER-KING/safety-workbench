import React, { useEffect, useState } from 'react'
import './SideNav.css'

export type NavKey = 'todo' | 'filter' | 'closedLoop' | 'reminder' | 'settings'

interface NavItem {
  key: NavKey
  label: string
  icon: React.ReactElement
}

const stroke = {
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.6,
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const
}

const NAV_ITEMS: NavItem[] = [
  {
    key: 'todo',
    label: '待办',
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M2.8 4.6l1.3 1.3 2.3-2.5M2.8 10l1.3 1.3 2.3-2.5M2.8 15.4l1.3 1.3 2.3-2.5" {...stroke} />
        <path d="M10.4 4.6h6.8M10.4 10h6.8M10.4 15.4h6.8" {...stroke} />
      </svg>
    )
  },
  {
    key: 'filter',
    label: '隐患筛选',
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M2.6 4.2h14.8L11.8 10v5.4l-3.6 2V10L2.6 4.2z" {...stroke} />
      </svg>
    )
  },
  {
    key: 'closedLoop',
    label: '周报',
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <rect x="2.6" y="3.4" width="14.8" height="10" rx="1.6" {...stroke} />
        <path d="M7 16.8h6M10 13.4v3.4" {...stroke} />
      </svg>
    )
  },
  {
    key: 'reminder',
    label: '提醒中心',
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <path d="M10 3a5 5 0 0 1 5 5v3.2l1.4 2.4H3.6L5 11.2V8a5 5 0 0 1 5-5z" {...stroke} />
        <path d="M8.2 16.4a1.9 1.9 0 0 0 3.6 0" {...stroke} />
      </svg>
    )
  },
  {
    key: 'settings',
    label: '设置中心',
    icon: (
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="10" cy="10" r="2.6" {...stroke} />
        <path
          d="M10 2.6v2.2M10 15.2v2.2M17.4 10h-2.2M4.8 10H2.6M15.2 4.8l-1.6 1.6M6.4 13.6l-1.6 1.6M15.2 15.2l-1.6-1.6M6.4 6.4L4.8 4.8"
          {...stroke}
        />
      </svg>
    )
  }
]

interface Props {
  current: NavKey
  onChange: (key: NavKey) => void
}

export default function SideNav({ current, onChange }: Props): React.ReactElement {
  // 版本号从主进程取（app.getVersion）。以前这里写死 0.1.0，
  // 结果发了 0.1.2 的包界面还显示 0.1.0——用户报问题时版本对不上最误导人
  const [version, setVersion] = useState('')

  useEffect(() => {
    let alive = true
    void window.api.appVersion().then((v) => {
      if (alive) setVersion(v)
    })
    return () => {
      alive = false
    }
  }, [])

  return (
    <nav className="sidenav">
      <ul className="sidenav-list">
        {NAV_ITEMS.map((item) => {
          const active = item.key === current
          return (
            <li key={item.key}>
              <button
                type="button"
                className={`sidenav-item${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => onChange(item.key)}
              >
                <span className="sidenav-icon">{item.icon}</span>
                <span className="sidenav-label">{item.label}</span>
              </button>
            </li>
          )
        })}
      </ul>

      <div className="sidenav-foot">
        <span className="sidenav-version">版本 {version || '…'}</span>
      </div>
    </nav>
  )
}
