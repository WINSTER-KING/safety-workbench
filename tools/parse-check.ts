/**
 * 开发期自检脚本：拿真实样例文件跑一遍 Excel 解析层，确认表头识别、分组行跳过、
 * 行数统计都对。不参与打包。
 *
 * 用法：
 *   npx esbuild tools/parse-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/parse-check.cjs --external:electron --external:exceljs --external:xlsx
 *   node tmp/parse-check.cjs
 */
import { readWorkbook, toImportResult } from '../src/main/excel/read'
import { displayText } from '../src/shared/values'

const DIR = 'C:\\Users\\user\\Desktop\\工作台'
const FILES = [
  '问题跟踪 - 2026-09-14T171525.803.xlsx',
  '重点隐患跟踪-20260909.xlsx',
  '闭环系统.xlsx',
  '所有隐患9.15.xlsx',
  // 用户按提示把老格式另存过来的那份
  '隐患分配.xlsx'
  // 隐患分配.xls（老格式）本工作台刻意不支持，末尾单独验证提示文案
]

async function main(): Promise<void> {
  for (const name of FILES) {
    const path = `${DIR}\\${name}`
    console.log('='.repeat(78))
    try {
      const lb = await readWorkbook(path)
      const info = toImportResult(lb)
      console.log(`${name}  [${info.format}]`)
      if (info.warnings.length) {
        for (const w of info.warnings) console.log(`  ⚠ ${w}`)
      }
      for (const s of info.sheets) {
        console.log(
          `  工作表「${s.name}」 表头在第 ${s.headerRow} 行 | ${s.headers.length} 列 | ` +
            `数据 ${s.dataRows} 行 | 空行 ${s.blankRows} | 分组行 ${s.groupRows.length}` +
            (s.groupRows.length ? ` (行号 ${s.groupRows.join(',')})` : '')
        )
        console.log(`    列名: ${s.headers.join(' | ')}`)
        const first = s.preview[0]
        if (first) {
          console.log(
            `    首行(前8列): ${first
              .slice(0, 8)
              .map((c) => displayText(c).slice(0, 14))
              .join(' | ')}`
          )
        }
        // 日期列单独完整打印，确认没有被时区推移一天
        const dateCols = s.headers
          .map((h, i) => ({ h, i }))
          .filter((x) => /时间|日期|期限/.test(x.h))
        for (const { h, i } of dateCols.slice(0, 3)) {
          const samples = s.preview.slice(0, 3).map((r) => displayText(r[i]))
          console.log(`    日期列「${h}」前3个值: ${samples.join(' , ') || '(全空)'}`)
        }
      }
    } catch (e) {
      console.log(`${name}  !! 失败: ${(e as Error).message}`)
    }
  }

  // 老格式 .xls 的提示文案要能照着做
  console.log('='.repeat(78))
  try {
    await readWorkbook(`${DIR}\\隐患分配.xls`)
    console.log('隐患分配.xls  !! 不该成功')
  } catch (e) {
    console.log('隐患分配.xls 的提示文案:')
    console.log((e as Error).message.replace(/^/gm, '    '))
  }
}

void main()
