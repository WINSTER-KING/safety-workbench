/**
 * 内置的预设筛选规则。
 *
 * 这几条是从用户真实台账里反推出来的常用口径，预先装好省得每次从零配。
 * 用户可以在界面上改条件，但删不掉（builtIn），因为删了就得凭记忆重建。
 */

import type { FilterRule, Condition } from './filter'
import { roleRef } from './filter'

/**
 * 「问题还没关闭」的默认状态。
 *
 * 2026-12-22 起把「已转隐患」也算进来——之前只认「工单待执行」。
 * 实际用的那份清单在设置中心可以增删（config.openStatuses），这是默认值。
 */
export const OPEN_PROBLEM_STATUSES = ['工单待执行', '已转隐患']

/**
 * 「问题状态属于未关闭状态」的条件。
 *
 * 值不写死在条件里，而是引用 config.openStatuses——用户在设置中心改清单，
 * 筛选预设和提醒规则就跟着变，不用再改规则。
 */
export function openStatusCondition(id: string): Condition {
  return { id, kind: 'inOpenStatuses', column: roleRef('status') }
}

/**
 * 老配置升级：
 *   「问题状态 等于 工单待执行」（最早的内置写法）
 *   「问题状态 属于指定 2 个值 [工单待执行, 已转隐患]」（上一版的内置写法）
 * 统一换成引用可配置清单的 inOpenStatuses。
 * 用户自己改过的条件不动。
 */
export function upgradeOpenStatusCondition(conds: Condition[]): Condition[] {
  return conds.map((c) => {
    if (c.column !== roleRef('status')) return c
    if (c.kind === 'equals' && c.value === '工单待执行') return openStatusCondition(c.id)
    if (
      c.kind === 'pickValues' &&
      JSON.stringify(c.picked) === JSON.stringify(OPEN_PROBLEM_STATUSES)
    ) {
      return openStatusCondition(c.id)
    }
    return c
  })
}

function c(id: string, rest: Omit<Condition, 'id'>): Condition {
  return { id, ...rest }
}

export function createBuiltInRules(): FilterRule[] {
  return [
    {
      id: 'builtin-scope-open',
      name: '我负责的整改中隐患',
      combinator: 'and',
      builtIn: true,
      note: '整改部门属于「我负责的范围」，且问题还没关闭（问题状态为「工单待执行」或「已转隐患」）。换范围方案后结果会跟着变。',
      conditions: [
        c('c1', {
          kind: 'inScope',
          column: roleRef('rectifyDept'),
          scopeField: 'rectifyDepts'
        }),
        openStatusCondition('c2')
      ]
    },
    {
      id: 'builtin-due-next-monday',
      name: '本周到期隐患',
      combinator: 'and',
      builtIn: true,
      note: '整改期限在下周一之前（含下周一）。这里的「下周一」是相对日期，每天打开都是按当天重算的。',
      conditions: [c('c1', { kind: 'dateRange', column: roleRef('deadline'), dateTo: '@nextMonday' })]
    },
    {
      id: 'builtin-scope-all',
      name: '我负责范围的全部隐患',
      combinator: 'and',
      builtIn: true,
      note: '只看整改部门是否属于「我负责的范围」，不管状态。',
      conditions: [
        c('c1', {
          kind: 'inScope',
          column: roleRef('rectifyDept'),
          scopeField: 'rectifyDepts'
        })
      ]
    },
    {
      id: 'builtin-major',
      name: '重要隐患',
      combinator: 'and',
      builtIn: true,
      note: '严重程度为「重要」的记录。',
      conditions: [c('c1', { kind: 'equals', column: roleRef('severity'), value: '重要' })]
    }
  ]
}
