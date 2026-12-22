import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

/**
 * 两个入口共用一个 HTML：主窗口用默认路径，提醒弹窗用 #popup。
 *
 * 弹窗刻意**动态加载**、也不引主界面那套样式：
 * 它是个独立的小窗口，只显示一条提醒，没必要把整个工作台的界面代码
 * 和几百 KB 的样式都装进去；而且主界面的样式会把背景刷成白色，
 * 弹窗需要透明背景来做圆角。
 */

/**
 * 界面出错时的兜底显示。
 *
 * 不这么做的话，渲染进程一挂窗口就是一片纯白——用户看不到任何信息，
 * 我在终端里也只能看到「vite 连上了」，排查时全靠猜。
 *
 * 这里用最朴素的 DOM 写，不依赖 React、不依赖样式表，
 * 保证「连 React 都没起来」这种情况也照样能显示出来。
 */
function showFatal(title: string, detail: string): void {
  const root = document.getElementById('root')
  if (!root) return
  const box = document.createElement('div')
  box.setAttribute(
    'style',
    [
      'font-family: "Microsoft YaHei UI","Microsoft YaHei",sans-serif',
      'font-size: 13px',
      'line-height: 1.8',
      'color: #1d1d1f',
      'background: #fff',
      'padding: 32px',
      'height: 100%',
      'box-sizing: border-box',
      'overflow: auto',
      'user-select: text'
    ].join(';')
  )
  const h = document.createElement('div')
  h.setAttribute('style', 'font-size: 18px; font-weight: 600; margin-bottom: 12px')
  h.textContent = `程序启动出错：${title}`
  const p = document.createElement('div')
  p.setAttribute('style', 'color: #5a5a60; margin-bottom: 16px')
  p.textContent = '把下面这段文字复制发给管理员，就能定位问题。'
  const pre = document.createElement('pre')
  pre.setAttribute(
    'style',
    [
      'background: #f7f7f9',
      'border: 1px solid #e3e3e8',
      'border-radius: 8px',
      'padding: 12px',
      'white-space: pre-wrap',
      'word-break: break-all',
      'margin: 0',
      'font-family: Consolas, monospace',
      'font-size: 12px'
    ].join(';')
  )
  pre.textContent = detail
  box.append(h, p, pre)
  root.replaceChildren(box)
}

// 这两条必须在 React 挂载之前注册，否则模块加载期的错误会被漏掉
window.addEventListener('error', (e) => {
  showFatal('脚本执行错误', `${e.message}\n\n位置：${e.filename}:${e.lineno}:${e.colno}`)
})
window.addEventListener('unhandledrejection', (e) => {
  const r = e.reason
  showFatal('异步操作出错', r instanceof Error ? `${r.message}\n\n${r.stack ?? ''}` : String(r))
})

const container = document.getElementById('root')

if (!container) {
  showFatal('页面结构缺失', '找不到 #root 挂载点')
} else if (window.location.hash.startsWith('#popup')) {
  void (async () => {
    // 弹窗只引这套"颜色和角度"，不引主界面那几百 KB 的样式——
    // 那些会把背景刷白，而弹窗要靠透明背景画硬投影
    await import('./styles/p5-tokens.css')
    const { default: PopupApp } = await import('./popup/PopupApp')
    createRoot(container).render(
      <StrictMode>
        <PopupApp />
      </StrictMode>
    )
  })()
} else {
  void (async () => {
    await import('./styles/tokens.css')
    await import('./styles/global.css')
    // P5 那套视觉。规则全部收在 `.p5` 类下面，没加这个类的页面完全不受影响
    await import('./styles/p5-tokens.css')
    await import('./styles/p5.css')
    const [{ default: App }, { default: ErrorBoundary }, { ConfigProvider }] = await Promise.all([
      import('./App'),
      import('./components/ErrorBoundary'),
      import('./store/config')
    ])
    createRoot(container).render(
      <StrictMode>
        <ErrorBoundary>
          <ConfigProvider>
            <App />
          </ConfigProvider>
        </ErrorBoundary>
      </StrictMode>
    )
  })()
}
