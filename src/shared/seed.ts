/**
 * 预置数据（公开版：全部是占位数据）。
 *
 * 预置数据刻意编进程序里、而不是只放在配置文件里——
 * 配置文件可能被外部改坏或覆盖，编进程序就随时能一键恢复。
 * 真实部署时在「设置中心」里按自己的实际情况把部门名、岗位对应关系改掉。
 */

import type { DeptDisplayName, PostAssignment, ScopeScheme } from './types'

/**
 * 预置的「我负责的整改部门」示例名单。
 *
 * 公开版用 部门A…部门J 占位。最后两个演示「同一单位的另一种写法」：
 * 那类数据里有的写「部门I」、有的写「部门J」。因为筛选是逐字匹配的，
 * 两种写法都得登记，否则带前缀的那份会静默漏掉几条。
 */
export const SEED_RECTIFY_DEPTS: string[] = [
  "部门A",
  "部门B",
  "部门C",
  "部门D",
  "部门E",
  "部门F",
  "部门G",
  "部门H",
  "部门I",
  "部门J",
]

/** 之后补进范围里的部门：老配置里没有，加载时自动补进预置方案（见 store.normalize） */
export const ADDED_RECTIFY_DEPTS: string[] = [
  "部门H",
]

export const SEED_SCHEME_NAME = '方案A'
export const SEED_SCHEME_ID = 'scheme-a'

/**
 * 预置的「部门显示名」示例。
 *
 * 只换给人看的标签，匹配用的原名一个字都不动——动了就筛不到数据了。
 */
export function createSeedDeptDisplayNames(): DeptDisplayName[] {
  return [
    { from: "部门G", to: "部门G简称" },
  ]
}

export function createSeedScheme(): ScopeScheme {
  return { id: SEED_SCHEME_ID, name: SEED_SCHEME_NAME, responsibleDepts: [], rectifyDepts: [...SEED_RECTIFY_DEPTS] };
}

/** 部门 + 岗位 → 整改人（占位示例） */
export function createSeedPostAssignments(): PostAssignment[] {
  return [
    { dutyPost: "岗位01", rectifyDept: "其他部门1", rectifier: "人员01" },
    { dutyPost: "岗位02", rectifyDept: "其他部门2", rectifier: "人员02" },
    { dutyPost: "岗位03", rectifyDept: "其他部门1", rectifier: "人员03" },
    { dutyPost: "岗位04", rectifyDept: "部门C", rectifier: "人员04" },
    { dutyPost: "岗位05", rectifyDept: "部门C", rectifier: "人员05" },
    { dutyPost: "岗位06", rectifyDept: "部门A", rectifier: "人员06" },
    { dutyPost: "岗位07", rectifyDept: "部门B", rectifier: "人员07" },
    { dutyPost: "岗位08", rectifyDept: "部门D", rectifier: "人员08" },
    { dutyPost: "岗位09", rectifyDept: "部门G", rectifier: "人员09" },
    { dutyPost: "岗位10", rectifyDept: "其他部门1", rectifier: "人员10" },
    { dutyPost: "岗位11", rectifyDept: "部门A", rectifier: "人员11" },
    { dutyPost: "岗位12", rectifyDept: "部门E", rectifier: "人员12" },
    { dutyPost: "岗位13", rectifyDept: "部门C", rectifier: "人员13" },
    { dutyPost: "岗位14", rectifyDept: "其他部门3", rectifier: "人员14" },
    { dutyPost: "岗位15", rectifyDept: "部门C", rectifier: "人员15" },
    { dutyPost: "岗位16", rectifyDept: "其他部门2", rectifier: "人员16" },
    { dutyPost: "岗位17", rectifyDept: "其他部门4", rectifier: "人员17" },
    { dutyPost: "岗位18", rectifyDept: "部门A", rectifier: "人员18" },
    { dutyPost: "岗位19", rectifyDept: "部门A", rectifier: "人员19" },
    { dutyPost: "岗位20", rectifyDept: "其他部门4", rectifier: "人员20" },
    { dutyPost: "岗位21", rectifyDept: "部门C", rectifier: "人员21" },
    { dutyPost: "岗位22", rectifyDept: "其他部门2", rectifier: "人员22" },
    { dutyPost: "岗位23", rectifyDept: "其他部门2", rectifier: "人员23" },
    { dutyPost: "岗位24", rectifyDept: "其他部门4", rectifier: "人员24" },
    { dutyPost: "岗位25", rectifyDept: "其他部门1", rectifier: "人员25" },
    { dutyPost: "岗位26", rectifyDept: "部门F", rectifier: "人员26" },
    { dutyPost: "岗位27", rectifyDept: "其他部门2", rectifier: "人员27" },
    { dutyPost: "岗位28", rectifyDept: "其他部门5", rectifier: "人员28" },
    { dutyPost: "岗位29", rectifyDept: "其他部门4", rectifier: "人员29" },
    { dutyPost: "岗位30", rectifyDept: "部门F", rectifier: "人员30" },
    { dutyPost: "岗位31", rectifyDept: "其他部门6", rectifier: "人员31" },
    { dutyPost: "岗位32", rectifyDept: "其他部门6", rectifier: "人员32" },
    { dutyPost: "岗位33", rectifyDept: "部门F", rectifier: "人员33" },
    { dutyPost: "岗位34", rectifyDept: "其他部门7", rectifier: "人员34" },
    { dutyPost: "岗位35", rectifyDept: "其他部门1", rectifier: "人员35" },
    { dutyPost: "岗位36", rectifyDept: "其他部门8", rectifier: "人员36" },
    { dutyPost: "岗位37", rectifyDept: "其他部门2", rectifier: "人员37" },
    { dutyPost: "岗位38", rectifyDept: "部门F", rectifier: "人员38" },
    { dutyPost: "岗位39", rectifyDept: "部门B", rectifier: "人员39" },
    { dutyPost: "岗位40", rectifyDept: "其他部门9", rectifier: "人员40" },
    { dutyPost: "岗位41", rectifyDept: "其他部门10", rectifier: "人员41" },
    { dutyPost: "岗位42", rectifyDept: "其他部门6", rectifier: "人员42" },
    { dutyPost: "岗位43", rectifyDept: "其他部门11", rectifier: "人员43" },
    { dutyPost: "岗位44", rectifyDept: "其他部门12", rectifier: "人员44" },
    { dutyPost: "岗位45", rectifyDept: "其他部门1", rectifier: "人员45" },
    { dutyPost: "岗位46", rectifyDept: "其他部门12", rectifier: "人员46" },
    { dutyPost: "岗位47", rectifyDept: "部门A", rectifier: "人员47" },
    { dutyPost: "岗位48", rectifyDept: "部门A", rectifier: "人员48" },
    { dutyPost: "岗位49", rectifyDept: "部门A", rectifier: "人员49" },
    { dutyPost: "岗位50", rectifyDept: "部门A", rectifier: "人员50" },
    { dutyPost: "岗位51", rectifyDept: "部门A", rectifier: "人员51" },
    { dutyPost: "岗位52", rectifyDept: "部门A", rectifier: "人员52" },
    { dutyPost: "岗位53", rectifyDept: "部门A", rectifier: "人员53" },
    { dutyPost: "岗位54", rectifyDept: "部门C", rectifier: "人员54" },
    { dutyPost: "岗位55", rectifyDept: "部门C", rectifier: "人员55" },
    { dutyPost: "岗位56", rectifyDept: "部门E", rectifier: "人员56" },
    { dutyPost: "岗位57", rectifyDept: "部门E", rectifier: "人员57" },
    { dutyPost: "岗位58", rectifyDept: "部门E", rectifier: "人员58" },
    { dutyPost: "岗位59", rectifyDept: "部门B", rectifier: "人员59" },
    { dutyPost: "岗位60", rectifyDept: "部门B", rectifier: "人员60" },
    { dutyPost: "岗位61", rectifyDept: "部门B", rectifier: "人员61" },
    { dutyPost: "岗位62", rectifyDept: "部门B", rectifier: "人员62" },
    { dutyPost: "岗位63", rectifyDept: "部门B", rectifier: "人员63" },
    { dutyPost: "岗位64", rectifyDept: "部门H", rectifier: "人员64" },
    { dutyPost: "岗位65", rectifyDept: "部门F", rectifier: "人员65" },
    { dutyPost: "岗位66", rectifyDept: "部门F", rectifier: "人员66" },
    { dutyPost: "岗位67", rectifyDept: "部门F", rectifier: "人员67" },
    { dutyPost: "岗位68", rectifyDept: "部门F", rectifier: "人员68" },
    { dutyPost: "岗位69", rectifyDept: "部门F", rectifier: "人员69" },
    { dutyPost: "岗位70", rectifyDept: "部门F", rectifier: "人员70" },
  ]
}
