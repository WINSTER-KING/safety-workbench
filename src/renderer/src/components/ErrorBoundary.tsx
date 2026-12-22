import { Component, type ErrorInfo, type ReactNode } from 'react'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
  info: string
}

/**
 * React 渲染期错误的兜底。
 *
 * 没有它的话，组件里抛一个异常整个界面就变白板——用户只知道"打不开"，
 * 我这边什么线索都拿不到。这里把错误内容和组件栈直接画在窗口里。
 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, info: '' }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ info: info.componentStack ?? '' })
    // 同时打到终端，方便从命令行日志里直接看到
    console.error('[界面] 组件渲染出错:', error.message, info.componentStack)
  }

  render(): ReactNode {
    const { error, info } = this.state
    if (!error) return this.props.children

    const detail = `${error.message}\n\n${error.stack ?? ''}\n\n组件栈：${info}`

    return (
      <div className="fatal">
        <div className="fatal-title">界面出错了</div>
        <div className="fatal-hint">
          把下面这段内容复制发给管理员即可定位问题。你的数据和设置都没有受影响。
        </div>
        <pre className="fatal-detail selectable">{detail}</pre>
        <div className="fatal-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void navigator.clipboard.writeText(detail)}
          >
            复制错误信息
          </button>
          <button type="button" className="btn btn-default" onClick={() => location.reload()}>
            重新加载
          </button>
        </div>
      </div>
    )
  }
}
