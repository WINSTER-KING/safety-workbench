import type React from 'react'
import './Wizard.css'

export interface WizardStep {
  /** 步骤标题，如「上传文件」 */
  title: string
  /** 该步骤要做什么，一句话 */
  brief?: string
}

interface Props {
  steps: WizardStep[]
  /** 当前步骤序号，从 0 开始 */
  current: number
  /** 当前步骤的操作说明，显示在内容区顶部 */
  instruction: React.ReactNode
  children: React.ReactNode
  /** 底部左/右侧的附加按钮 */
  extra?: React.ReactNode
  onPrev?: () => void
  onNext?: () => void
  nextLabel?: string
  nextDisabled?: boolean
  nextTitle?: string
  /** 隐藏"下一步"（最后一步用自定义按钮时） */
  hideNext?: boolean
}

export default function Wizard({
  steps,
  current,
  instruction,
  children,
  extra,
  onPrev,
  onNext,
  nextLabel = '下一步',
  nextDisabled = false,
  nextTitle,
  hideNext = false
}: Props): React.ReactElement {
  return (
    <div className="wizard">
      <ol className="wizard-steps">
        {steps.map((step, i) => {
          const state = i < current ? 'done' : i === current ? 'active' : 'todo'
          return (
            <li key={step.title} className={`wizard-step is-${state}`}>
              <span className="wizard-dot">{i < current ? '✓' : i + 1}</span>
              <span className="wizard-step-text">
                <span className="wizard-step-title">{step.title}</span>
                {step.brief ? <span className="wizard-step-brief">{step.brief}</span> : null}
              </span>
              {i < steps.length - 1 ? <span className="wizard-arrow" aria-hidden="true" /> : null}
            </li>
          )
        })}
      </ol>

      <div className="wizard-panel">
        <div className="wizard-instruction">{instruction}</div>
        <div className="wizard-body">{children}</div>

        <div className="wizard-footer">
          <div className="wizard-footer-left">{extra}</div>
          <div className="wizard-footer-right">
            <button
              type="button"
              className="btn btn-default"
              disabled={current === 0 || !onPrev}
              onClick={onPrev}
            >
              上一步
            </button>
            {hideNext ? null : (
              <button
                type="button"
                className="btn btn-primary"
                disabled={nextDisabled}
                title={nextTitle}
                onClick={onNext}
              >
                {nextLabel}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
