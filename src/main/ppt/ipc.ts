import { ipcMain, shell } from 'electron'
import { IPC } from '../../shared/types'
import type { PptResult, SupervisionSummary, WeeklyGeneratePayload } from '../../shared/ppt'
import {
  generate,
  generateSupervision,
  generateWeekly,
  inspectSupervisionTemplate,
  inspectTemplate,
  prepare,
  prepareSupervision,
  type SupervisionGeneratePayload,
  type TemplateInfo
} from './generate'

/**
 * 重点隐患 PPT（模块三）的 IPC。
 *
 * 三步走：读模板结构 → 走一遍数据准备（界面拿它做确认和预览）→ 真生成。
 * 准备和生成分开，是为了让用户在**生成之前**就看到会填进去什么、
 * 以及有哪些记录被筛掉了/没关联上——不能等生成完才发现少了东西。
 *
 * 新版汇报 PPT（第 1 页 HSE 监督助手）也是同一套走法，单独一组通道：
 * 它用的是自己的内置底稿和「监督台账」，不碰重点隐患那套数据。
 */
export function registerPptIpc(): void {
  /**
   * 选完模板就调一次：看每页有什么、标题能不能改。
   * 传 null 表示"没选过"——会用内置模板，返回里 builtIn 为 true。
   */
  ipcMain.handle(
    IPC.pptInspectTemplate,
    (_e, templatePath: string | null): Promise<TemplateInfo> => inspectTemplate(templatePath)
  )

  ipcMain.handle(IPC.pptPrepare, (_e, keyFilePath: string) => prepare(keyFilePath))

  ipcMain.handle(
    IPC.pptGenerate,
    (
      _e,
      payload: {
        keyFilePath: string
        /** null 表示用内置模板 */
        templatePath: string | null
        outputPath: string
        titles?: Partial<Record<'page1' | 'page2' | 'page3', string>>
      }
    ): Promise<PptResult> =>
      generate(payload.keyFilePath, payload.templatePath, payload.outputPath, payload.titles)
  )

  /** 生成完在文件管理器里把那个文件选出来，省得用户自己去找 */
  ipcMain.handle(IPC.pptRevealOutput, (_e, outputPath: string) => {
    shell.showItemInFolder(outputPath)
  })

  // --- 新版汇报 PPT：只更新第 1 页（HSE 监督助手） -------------------------

  ipcMain.handle(
    IPC.pptInspectSupervisionTemplate,
    (_e, templatePath: string | null): Promise<TemplateInfo> =>
      inspectSupervisionTemplate(templatePath)
  )

  ipcMain.handle(
    IPC.pptPrepareSupervision,
    (_e, ledgerPath: string): Promise<SupervisionSummary> => prepareSupervision(ledgerPath)
  )

  ipcMain.handle(
    IPC.pptGenerateSupervision,
    (_e, payload: SupervisionGeneratePayload): Promise<PptResult> => generateSupervision(payload)
  )

  // --- 周报：一次生成 4 页 --------------------------------------------------

  ipcMain.handle(
    IPC.pptGenerateWeekly,
    (_e, payload: WeeklyGeneratePayload): Promise<PptResult> => generateWeekly(payload)
  )
}
