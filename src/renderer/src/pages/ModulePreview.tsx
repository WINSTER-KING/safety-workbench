import type React from 'react'
import PageHead from '../components/PageHead'
import Wizard, { type WizardStep } from '../components/Wizard'

interface Props {
  title: string
  desc: string
  steps: WizardStep[]
  currentStep: number
  instruction: string
  /** 该模块计划实现的能力，按条列给用户确认 */
  planned: string[]
}

/**
 * 尚未开发的模块占位。
 * 刻意把计划中的向导步骤画出来，让用户先确认流程设计，而不是看一片白板。
 */
export default function ModulePreview({
  title,
  desc,
  steps,
  currentStep,
  instruction,
  planned
}: Props): React.ReactElement {
  return (
    <div className="page">
      <PageHead title={title} desc={desc} />
      <Wizard
        steps={steps}
        current={currentStep}
        instruction={instruction}
        nextDisabled
        nextTitle="该模块尚未开发"
      >
        <div className="empty-state">
          <span className="empty-title">该模块尚未开发</span>
          <span className="empty-hint">当前进度：项目骨架。上方是从你需求里拆出的步骤流程，请先确认这个流程对不对。</span>
          <ul className="planned-list">
            {planned.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      </Wizard>
    </div>
  )
}
