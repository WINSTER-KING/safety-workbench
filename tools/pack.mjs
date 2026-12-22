/**
 * 打包入口。
 *
 * 为什么要包一层：electron-builder 在打包时会从 GitHub 下载两份东西
 * （Electron 二进制、以及 winCodeSign/nsis 这些工具包），国内网络经常
 * 卡到超时退出——报错是 `Timeout awaiting 'request' for 600000ms`。
 * 这里统一先把镜像指到 npmmirror，再调 electron-builder。
 *
 * 用法：
 *     node tools/pack.mjs --dir     出免安装目录（release/win-unpacked）
 *     node tools/pack.mjs           出 nsis 安装包
 *
 * 想强制用官方源（比如在国外）：启动前设 NO_MIRROR=1。
 */
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

if (!process.env.NO_MIRROR) {
  process.env.ELECTRON_MIRROR ??= 'https://npmmirror.com/mirrors/electron/'
  process.env.ELECTRON_BUILDER_BINARIES_MIRROR ??=
    'https://npmmirror.com/mirrors/electron-builder-binaries/'
  console.log('[打包] 使用 npmmirror 镜像下载工具链')
}

const cli = require.resolve('electron-builder/cli.js')
const r = spawnSync(process.execPath, [cli, ...process.argv.slice(2)], { stdio: 'inherit' })
process.exit(r.status ?? 1)
