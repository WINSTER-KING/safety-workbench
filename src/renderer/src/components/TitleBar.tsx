import { useEffect, useState } from 'react'
import type { WindowState } from '@shared/types'
import './TitleBar.css'

/** 内联 SVG，不依赖任何图标字体或图片资源（运行时离线要求） */
function IconMinimize(): React.ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <path d="M1 5.5h9" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  )
}

function IconMaximize(): React.ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <rect
        x="1.1"
        y="1.1"
        width="8.8"
        height="8.8"
        rx="1.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
      />
    </svg>
  )
}

function IconRestore(): React.ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <rect
        x="1.1"
        y="3.1"
        width="6.8"
        height="6.8"
        rx="1.4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
      />
      <path
        d="M3.4 3.1V2.5a1.4 1.4 0 0 1 1.4-1.4h3.7a1.4 1.4 0 0 1 1.4 1.4v3.7a1.4 1.4 0 0 1-1.4 1.4h-.6"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.1"
      />
    </svg>
  )
}

function IconClose(): React.ReactElement {
  return (
    <svg width="11" height="11" viewBox="0 0 11 11" aria-hidden="true">
      <path
        d="M1.4 1.4l8.2 8.2M9.6 1.4L1.4 9.6"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeLinecap="round"
      />
    </svg>
  )
}

export default function TitleBar(): React.ReactElement {
  const [state, setState] = useState<WindowState>({ maximized: false, fullscreen: false })

  useEffect(() => {
    void window.api.window.getState().then(setState)
    // 主进程负责推送最大化/还原变化，这里只订阅
    return window.api.window.onStateChanged(setState)
  }, [])

  const isMax = state.maximized || state.fullscreen

  return (
    <header className="titlebar">
      <div className="titlebar-drag" onDoubleClick={() => void window.api.window.toggleMaximize()}>
        <span className="titlebar-app">个人安全工作台</span>
      </div>

      <div className="titlebar-actions">
        <button
          type="button"
          className="win-btn"
          title="最小化"
          aria-label="最小化"
          onClick={() => void window.api.window.minimize()}
        >
          <IconMinimize />
        </button>
        <button
          type="button"
          className="win-btn"
          title={isMax ? '向下还原' : '最大化'}
          aria-label={isMax ? '向下还原' : '最大化'}
          onClick={() => void window.api.window.toggleMaximize()}
        >
          {isMax ? <IconRestore /> : <IconMaximize />}
        </button>
        <button
          type="button"
          className="win-btn win-btn-close"
          title="关闭"
          aria-label="关闭"
          onClick={() => void window.api.window.close()}
        >
          <IconClose />
        </button>
      </div>
    </header>
  )
}
