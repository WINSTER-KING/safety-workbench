/**
 * 开发期自检：新版汇报 PPT 第 1 页（HSE 监督助手）的统计与生成。
 *
 * 口径是拿用户 12/11 那版 PPT 反推并逐项核对过的：
 *   待整改 = 问题状态「已提交」
 *   超期   = 待整改 且 整改期限 ≤ 当天（含当天）
 * 用 12/11 那版台账算出来必须正好是 299 / 30（生产 14、施工 16），
 * 按人的图必须和模板上的 24 个人逐个吻合。
 *
 * 用法（在项目根目录跑）：
 *   npx esbuild tools/supervision-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/supervision-check.cjs --alias:electron=./tools/stub-electron.ts
 *   node tmp/supervision-check.cjs
 */
import { existsSync, mkdirSync } from 'node:fs'
import { loadSupervisionSummary } from '../src/main/supervision/ledger'
import {
  findSupervisionSlide,
  generateSupervision,
  inspectSupervisionTemplate
} from '../src/main/ppt/generate'

const F4 = 'E:/监督台账 (4).xlsx'
const F5 = 'E:/监督台账 (5).xlsx'
const DIR = process.env.WB_TEST_DIR ?? 'tmp'
mkdirSync(DIR, { recursive: true })

let pass = 0
let fail = 0

function eq(label: string, actual: unknown, expected: unknown): void {
  const a = String(actual)
  const e = String(expected)
  if (a === e) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}：实际 ${a}，期望 ${e}`)
  }
}

function ok(label: string, cond: boolean, detail = ''): void {
  if (cond) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}${detail ? `：${detail}` : ''}`)
  }
}

/** 12/11 那版 PPT 图上 24 个人的「待整改 / 超期」 */
const PPT_PERSON: [string, number, number][] = [
  ['安室霖', 2, 0],
  ['人员08', 47, 3],
  ['人员05', 2, 0],
  ['人员49', 1, 0],
  ['人员06', 32, 10],
  ['人员43', 11, 0],
  ['人员18', 1, 0],
  ['人员48', 1, 0],
  ['人员14', 19, 4],
  ['卢训彬', 1, 1],
  ['潘弘', 4, 0],
  ['蒲荣恒', 9, 0],
  ['人员11', 59, 0],
  ['人员07', 8, 3],
  ['人员51', 2, 0],
  ['徐斗', 2, 0],
  ['杨骁', 8, 1],
  ['易恒', 10, 0],
  ['余德洪', 1, 0],
  ['人员04', 23, 0],
  ['人员58', 7, 0],
  ['人员39', 12, 0],
  ['人员17', 10, 6],
  ['人员32', 13, 1]
]

async function main(): Promise<void> {
  console.log('【1】12/11 的台账 → 必须和 PPT 上一分不差')
  const s4 = await loadSupervisionSummary(F4, new Date(Date.UTC(2026, 11, 11)))
  eq('总条数', s4.totalRows, 2000)
  eq('待整改（已提交）', s4.pending, 299)
  eq('超期（期限 ≤ 12-11）', s4.overdue, 30)
  eq('超期 · 生产', s4.overdueProd, 14)
  eq('超期 · 施工', s4.overdueConstr, 16)
  eq('没填整改人的待整改', s4.blankPersonPending, 14)
  eq('没填整改人的超期', s4.blankPersonOverdue, 1)
  eq('图上人数', s4.byPerson.length, 24)

  let personMismatch = 0
  for (const [name, pending, overdue] of PPT_PERSON) {
    const got = s4.byPerson.find((p) => p.name === name)
    if (!got) {
      personMismatch++
      console.log(`    缺了 ${name}`)
      continue
    }
    if (got.pending !== pending || got.overdue !== overdue) {
      personMismatch++
      console.log(`    ${name}：实际 ${got.pending}/${got.overdue}，PPT 上 ${pending}/${overdue}`)
    }
  }
  eq('24 个人逐个吻合（待整改 / 超期）', personMismatch, 0)

  console.log()
  console.log('【2】12/16 那版（今天=12-17）用同一口径')
  const s5 = await loadSupervisionSummary(F5, new Date(Date.UTC(2026, 11, 17)))
  eq('总条数', s5.totalRows, 2000)
  eq('待整改', s5.pending, 336)
  eq('超期', s5.overdue, 68)
  eq('超期 · 生产', s5.overdueProd, 29)
  eq('超期 · 施工', s5.overdueConstr, 39)
  eq('没填整改人的待整改', s5.blankPersonPending, 18)
  eq('图上人数', s5.byPerson.length, 26)

  console.log()
  console.log('【3】模板里认得出第 1 页')
  const tpl = await inspectSupervisionTemplate(null)
  eq('用的是内置底稿', tpl.builtIn, true)
  ok('底稿文件是 report-template.pptx', tpl.path.endsWith('report-template.pptx'), tpl.path)
  const slide = findSupervisionSlide(tpl)
  ok('找到 HSE 监督助手那一页', !!slide, '没找到')
  eq('它是第 1 页（下标 0）', slide?.index, 0)
  const chartShape = slide?.shapes.find((sh) => sh.hasChart)
  eq('图表系列名', (chartShape?.chartSeries ?? []).join('/'), '待整改问题数量/超期问题数量')
  const numShape = slide?.shapes.find((sh) => (sh.text ?? '').includes('待整改'))
  ok('找到写着「待整改…」的文本框', !!numShape, numShape?.name)

  console.log()
  console.log('【4】真生成一份（只动第 1 页）')
  const out = `${DIR}/supervision-check.pptx`
  const r = await generateSupervision({
    ledgerPath: F4,
    templatePath: null,
    outputPath: out,
    manualTotal: '4836'
  })
  eq('生成成功', r.ok, true)
  const p1 = r.pages?.[0]
  eq('只处理了 1 页', r.pages?.length, 1)
  eq('第 1 页的 7 个数字都换掉', p1?.numbers, 7)
  eq('图表 24 个数据点', p1?.chartPoints, 24)
  ok('产物在', existsSync(out), out)

  console.log()
  console.log(`结果：通过 ${pass}，失败 ${fail}`)
  process.exit(fail === 0 ? 0 : 1)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
