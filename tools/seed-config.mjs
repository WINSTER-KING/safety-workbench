/**
 * 把已知的预置数据合并进程序配置。
 *
 * 用法（在项目根目录）：
 *     node tools/seed-config.mjs           只补缺的，不动已有的
 *     node tools/seed-config.mjs --prune   顺便清掉「不在当前范围内」的对应关系
 *
 * 做两件事：
 *   1. 写入「我负责的范围」方案：整改部门那 10 个组
 *   2. 写入「岗位对应关系」：部门+岗位 → 整改人（公开版为占位示例）
 *
 * 是**合并**不是覆盖：已经存在的项保留用户改过的值，只补缺的。
 * 所以可以反复跑，不会把你手工调过的东西冲掉。
 *
 * 岗位对应关系只补**当前范围内**的部门。将来在设置中心里加了新部门，
 * 再跑一次这个脚本，那个部门的对应关系就会自动补进来。
 */

import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const APP_DIR_NAME = 'safety-workbench'
const SCHEME_ID = 'scheme-a'
const SCHEME_NAME = '方案A'

/**
 * 「我负责的整改部门」示例名单（公开版占位）。
 *
 * 最后两个演示同一单位的不同写法：筛选是逐字匹配的，两种都得登记。
 */
const RECTIFY_DEPTS = [
  '部门A',
  '部门B',
  '部门C',
  '部门D',
  '部门E',
  '部门F',
  '部门G',
  '部门H',
  '部门I',
  '部门J'
]

function configPath() {
  const appData =
    process.env.APPDATA ??
    (process.env.USERPROFILE ? join(process.env.USERPROFILE, 'AppData', 'Roaming') : '')
  if (!appData) throw new Error('找不到 APPDATA 目录，无法定位配置文件。')
  return join(appData, APP_DIR_NAME, 'config.json')
}

const path = configPath()
if (!existsSync(path)) {
  console.error(`配置文件不存在：${path}`)
  console.error('先启动一次程序（npm run dev），让它把配置文件生成出来，再跑这个脚本。')
  process.exit(1)
}

const config = JSON.parse(readFileSync(path, 'utf8'))
const scriptDir = dirname(fileURLToPath(import.meta.url))
const seedPosts = JSON.parse(readFileSync(join(scriptDir, 'seed', 'post-assignments.json'), 'utf8'))

let changed = false

// ---------------------------------------------------------------------------
// 1. 范围方案
// ---------------------------------------------------------------------------

config.scope ??= { activeId: null, schemes: [] }
config.scope.schemes ??= []

// 按 id 或同名匹配：之前手工试过一遍，可能已经有一条同名的了，
// 那就把它补齐而不是再加一条重名的
let scheme = config.scope.schemes.find((s) => s.id === SCHEME_ID)
if (!scheme) scheme = config.scope.schemes.find((s) => s.name === SCHEME_NAME)

if (!scheme) {
  scheme = { id: SCHEME_ID, name: SCHEME_NAME, responsibleDepts: [], rectifyDepts: [] }
  config.scope.schemes.push(scheme)
  console.log(`已新建范围方案「${SCHEME_NAME}」`)
  changed = true
} else {
  console.log(`范围方案「${SCHEME_NAME}」已存在，只补缺的整改部门`)
}

const depts = new Set(scheme.rectifyDepts ?? [])
let deptAdded = 0
for (const d of RECTIFY_DEPTS) {
  if (depts.has(d)) continue
  depts.add(d)
  deptAdded++
}
if (deptAdded > 0) {
  scheme.rectifyDepts = [...depts]
  console.log(`  补入整改部门 ${deptAdded} 个，现在共 ${scheme.rectifyDepts.length} 个`)
  changed = true
}

if (config.scope.activeId !== scheme.id) {
  config.scope.activeId = scheme.id
  console.log('并设为当前启用方案')
  changed = true
}

// ---------------------------------------------------------------------------
// 2. 岗位对应关系（只补范围内的部门）
// ---------------------------------------------------------------------------

config.postAssignments ??= []

const inScope = new Set(scheme.rectifyDepts ?? [])
const applicable = seedPosts.filter((p) => inScope.has(p.rectifyDept))
const skipped = seedPosts.filter((p) => !inScope.has(p.rectifyDept))

if (skipped.length > 0) {
  const deptNames = [...new Set(skipped.map((p) => p.rectifyDept))].join('、')
  console.log(`预置数据里有 ${skipped.length} 条属于范围外的部门，跳过不补（涉及：${deptNames}）`)
}

const keyOf = (p) => `${p.rectifyDept} ${p.dutyPost}`
const have = new Set(config.postAssignments.map(keyOf))
let added = 0
for (const p of applicable) {
  if (have.has(keyOf(p))) continue
  config.postAssignments.push({ ...p })
  have.add(keyOf(p))
  added++
}
if (added > 0) {
  console.log(`已补入岗位对应关系 ${added} 条（原有 ${have.size - added} 条保持不变）`)
  changed = true
} else {
  console.log(`岗位对应关系已有 ${have.size} 条，无新增`)
}

// ---------------------------------------------------------------------------
// 3. 部门显示名（只补缺的）
// ---------------------------------------------------------------------------

/**
 * 台账里写全称、汇报材料里用简称的部门。
 * **匹配用的原名一个字都不能动**——动了就筛不到数据了，这里只加显示名。
 */
const DEPT_DISPLAY_NAMES = [{ from: '部门G', to: '部门G简称' }]

config.deptDisplayNames ??= []
const haveAlias = new Set(config.deptDisplayNames.map((a) => a.from))
let aliasAdded = 0
for (const a of DEPT_DISPLAY_NAMES) {
  if (haveAlias.has(a.from)) continue
  config.deptDisplayNames.push({ ...a })
  haveAlias.add(a.from)
  aliasAdded++
}
if (aliasAdded > 0) {
  console.log(`已补入部门显示名 ${aliasAdded} 条`)
  changed = true
}

// ---------------------------------------------------------------------------
// 4. 清掉范围外的（只在传了 --prune 时做）
// ---------------------------------------------------------------------------

if (process.argv.includes('--prune')) {
  const before = config.postAssignments.length
  config.postAssignments = config.postAssignments.filter((p) => inScope.has(p.rectifyDept))
  const removed = before - config.postAssignments.length
  if (removed > 0) {
    console.log(`已清掉 ${removed} 条范围外的对应关系`)
    changed = true
  } else {
    console.log('没有范围外的对应关系需要清理')
  }
}

// ---------------------------------------------------------------------------

if (changed) {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify(config, null, 2), 'utf8')
  console.log(`\n已写入：${path}`)
  console.log(
    `现在共 ${config.postAssignments.length} 条岗位对应关系、${config.scope.schemes.length} 套范围方案。`
  )
  console.log('重启程序即可生效（在「设置中心」里可以查看和修改）。')
} else {
  console.log('\n没有需要写入的内容。')
}
