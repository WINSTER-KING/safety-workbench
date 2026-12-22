/**
 * 统计表生成（模块二）的数据结构。
 *
 * 这一块**只做 Excel 统计表，不做 PPT**——PPT 归模块三。
 * 分组维度按用户提供的样例来：整改部门、整改责任人。
 */

export interface StatsOptions {
  /**
   * 只统计「我负责的整改部门」范围内的数据。
   * 用户明确说过：不管的部门的数据不要出现在汇报材料里。
   */
  onlyMyScope: boolean
  /** 整改人缺失时，是否用「部门+岗位」的对应关系补 */
  useMapping: boolean
}

export interface StatsGroup {
  name: string
  count: number
}

export interface StatsDimension {
  groups: StatsGroup[]
  /** 参与统计的行数 */
  total: number
  /** 该维度取不到值的行数 */
  missing: number
  /** 其中有多少是靠岗位对应关系补出来的 */
  fromMapping: number
}

export interface StatsResult {
  byDept: StatsDimension
  byPerson: StatsDimension
  rowCount: number
  /**
   * 因为不属于「我负责的部门」而被排除掉的行数。
   * 不显示出来的话，用户会以为数据丢了。
   */
  excludedByScope: number
  /** 用的哪个文件（文件名），界面上要显示出来 */
  sourceFile: string
  /** 文件里一共有多少行（排除范围之前） */
  sourceRows: number
  /** 列没映射好、文件找不到之类的提示 */
  problem?: string
}

/** 从数据里的整改期限范围推出来的统计周期 */
export interface PeriodSuggestion {
  from: string
  to: string
}
