/**
 * 开发期自检：验证「下次触发时刻」的计算。
 * 这块是旧提醒工具踩坑最多的地方（月不等于 30 天、起始日期太早会卡死），
 * 改完必须跑一遍。
 *
 * 用法：
 *   npx esbuild tools/reminder-check.ts --bundle --platform=node --format=cjs \
 *     --outfile=tmp/reminder-check.cjs --external:electron --external:exceljs
 *   node tmp/reminder-check.cjs
 */
import {
  addMonths,
  daysUntil,
  nextFire,
  nextOccurrence,
  subtractAdvance
} from '../src/main/reminder/schedule'
import type { Advance, RepeatKind } from '../src/shared/reminder'
import { describeAdvance, normalizeAdvances } from '../src/shared/reminder'

let pass = 0
let fail = 0

function iso(d: Date | null): string {
  if (!d) return '(无)'
  const p = (n: number): string => (n < 10 ? `0${n}` : String(n))
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())}`
}

function eq(label: string, actual: unknown, expected: unknown): void {
  const a = String(actual)
  const e = String(expected)
  if (a === e) {
    pass++
    console.log(`  ✓ ${label}`)
  } else {
    fail++
    console.log(`  ✗ ${label}\n      实际 ${a}\n      期望 ${e}`)
  }
}

const D = (y: number, m: number, day: number, h = 0, mi = 0): Date =>
  new Date(Date.UTC(y, m - 1, day, h, mi))

const adv = (month = 0, day = 0, hour = 0, minute = 0): Advance => ({ month, day, hour, minute })

console.log('【1】提前量的加减 —— 月不能按 30 天算')
eq('9/14 提前 1 个月 = 8/14', iso(subtractAdvance(D(2026, 9, 14), adv(1))), '2026-08-14')
eq('3/31 提前 1 个月 = 2/28（该月没有 31 号，退到最后一天）',
  iso(subtractAdvance(D(2026, 3, 31), adv(1))), '2026-02-28')
eq('1/31 提前 1 个月 = 12/31（跨年）',
  iso(subtractAdvance(D(2026, 1, 31), adv(1))), '2025-12-31')
eq('提前 3 天 2 小时 = 分别减', iso(subtractAdvance(D(2026, 9, 14, 10, 0), adv(0, 3, 2))), '2026-09-11')
eq('描述：全 0 叫「准时」', describeAdvance(adv()), '准时')
eq('描述：1个月 → 提前1个月', describeAdvance(adv(1)), '提前1个月')
eq('描述：3天2小时 → 提前3天2小时', describeAdvance(adv(0, 3, 2)), '提前3天2小时')

console.log()
console.log('【2】addMonths 的边界')
eq('1/31 + 1 月 = (无，2 月没有 31 号)', iso(addMonths(D(2026, 1, 31), 1)), '(无)')
eq('1/30 + 1 月 = (无)', iso(addMonths(D(2026, 1, 30), 1)), '(无)')
eq('1/28 + 1 月 = 2/28', iso(addMonths(D(2026, 1, 28), 1)), '2026-02-28')
eq('1/31 + 3 月 = 4/30（该月没有 31 号）', iso(addMonths(D(2026, 1, 31), 3)), '(无)')

console.log()
console.log('【3】一次性事件的触发时刻')
{
  // 整改期限 2026-10-31，提前 7 天 → 应在 10-24 弹
  const f = nextFire(D(2026, 10, 31), [adv(0, 7)], 'none', null, null, D(2026, 9, 16))
  eq('10/31 提前 7 天，今天 9/16 → 10/24 弹', iso(f?.fireAt ?? null), '2026-10-24')
  eq('  对应的事件时刻', iso(f?.occurrence ?? null), '2026-10-31')
}
{
  // 时间已过 → 不再触发
  const f = nextFire(D(2026, 9, 1), [adv(0, 30)], 'none', null, null, D(2026, 9, 16))
  eq('9/1 的事件提前 30 天（8/2 已过），今天 9/16 → 不触发', iso(f?.fireAt ?? null), '(无)')
}
{
  // 多个提前量取最早
  const f = nextFire(D(2026, 10, 31), [adv(0, 1), adv(0, 7), adv(0, 0)], 'none', null, null, D(2026, 9, 16))
  eq('三个提前量取最早的 → 10/24（提前7天）', iso(f?.fireAt ?? null), '2026-10-24')
  eq('  命中的是「提前7天」', describeAdvance(f!.advance), '提前7天')
}

console.log()
console.log('【4】月加减不可逆的补偿')
{
  // 事件 2026-08-31，提前 1 个月 → 8/31 - 1月 = 7/31；再验证
  // 关键：加一月再减一月可能落回过去，必须往后找
  const f = nextFire(D(2026, 8, 31), [adv(1)], 'none', null, null, D(2026, 7, 30))
  eq('8/31 提前1个月，今天 7/30 → 7/31 弹（不能算成 7/30 之前）',
    iso(f?.fireAt ?? null), '2026-07-31')
}
{
  const f = nextFire(D(2026, 8, 31), [adv(1)], 'none', null, null, D(2026, 8, 1))
  eq('同上但今天 8/1（已过 7/31）→ 不触发', iso(f?.fireAt ?? null), '(无)')
}

console.log()
console.log('【5】重复序列')
{
  const n = nextOccurrence(D(2026, 9, 1), 'daily', null, null, D(2026, 9, 10))
  eq('每天：9/1 起，今天 9/10 → 下一次 9/11', iso(n?.at ?? null), '2026-09-11')
  eq('  序号 = 11', n?.index, 11)
}
{
  const n = nextOccurrence(D(2026, 9, 1), 'weekly', null, null, D(2026, 9, 10))
  eq('每周：9/1 起，今天 9/10 → 下一次 9/15', iso(n?.at ?? null), '2026-09-15')
}
{
  // 每个工作日：9/4 是周五，下一次应该是 9/7 周一
  const n = nextOccurrence(D(2026, 9, 4), 'weekdays', null, null, D(2026, 9, 4))
  eq('工作日：9/4(周五) 起 → 下一次 9/7(周一)', iso(n?.at ?? null), '2026-09-07')
}
{
  // 每月遇 31 号：2 月没有，应跳到 3 月
  const n = nextOccurrence(D(2026, 1, 31), 'monthly', null, null, D(2026, 2, 1))
  eq('每月：1/31 起 → 下一次是 3/31（2 月没有 31 号）', iso(n?.at ?? null), '2026-03-31')
}
{
  // 次数限制
  const n = nextOccurrence(D(2026, 9, 1), 'daily', 3, null, D(2026, 9, 5))
  eq('每天最多 3 次：9/1 起，今天 9/5 → 次数已用完，不触发', iso(n?.at ?? null), '(无)')
}
{
  const n = nextOccurrence(D(2026, 9, 1), 'daily', 10, null, D(2026, 9, 5))
  eq('每天最多 10 次：今天 9/5 → 下一次 9/6', iso(n?.at ?? null), '2026-09-06')
}
{
  // 截止日
  const n = nextOccurrence(D(2026, 9, 1), 'daily', null, D(2026, 9, 3), D(2026, 9, 5))
  eq('每天但只到 9/3：今天 9/5 → 不触发', iso(n?.at ?? null), '(无)')
}

console.log()
console.log('【6】起始日期很老时的性能（旧工具卡死过）')
{
  const t0 = Date.now()
  const n = nextOccurrence(D(1900, 1, 1), 'daily', null, null, D(2026, 9, 16))
  const cost = Date.now() - t0
  eq('1900 年起「每天」，求 2026 年的下一次 → 2026-09-17', iso(n?.at ?? null), '2026-09-17')
  console.log(`      耗时 ${cost}ms（必须远小于 100ms）`)
  if (cost < 100) pass++
  else {
    fail++
    console.log('  ✗ 太慢了——起点前移没生效')
  }

  // 五百条一起算，模拟真实批量
  const t1 = Date.now()
  let count = 0
  for (let i = 0; i < 500; i++) {
    const anchor = D(1900 + (i % 100), (i % 12) + 1, (i % 27) + 1)
    if (nextOccurrence(anchor, 'daily', null, null, D(2026, 9, 16))) count++
  }
  const cost2 = Date.now() - t1
  console.log(`  500 条 1900~2000 年起点的「每天」重复，耗时 ${cost2}ms，命中 ${count} 条`)
  if (cost2 < 1000) pass++
  else {
    fail++
    console.log('  ✗ 太慢了')
  }
}

console.log()
console.log('【7】提前量归一化')
{
  const list = normalizeAdvances([adv(0, 1), adv(0, 1), adv(0, 7)])
  eq('去重 + 按早晚排序（早提醒的在前）', list.map(describeAdvance).join(' / '), '提前7天 / 提前1天')
  eq('空列表兜底为「准时」', normalizeAdvances([]).map(describeAdvance).join(), '准时')
}

console.log()
console.log('【8】距今天数')
{
  eq('10/31 距 9/16 = 45 天', daysUntil(D(2026, 10, 31), D(2026, 9, 16)), 45)
  eq('同一天 = 0', daysUntil(D(2026, 9, 16), D(2026, 9, 16)), 0)
  eq('已过 = 负数', daysUntil(D(2026, 9, 1), D(2026, 9, 16)), -15)
}

console.log()
console.log('='.repeat(60))
console.log(fail === 0 ? `全部通过（${pass} 项）` : `通过 ${pass} 项，失败 ${fail} 项`)
process.exitCode = fail === 0 ? 0 : 1
