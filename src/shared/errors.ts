/**
 * 把主进程抛过来的错误整理成能直接给用户看的一句话。
 *
 * `ipcRenderer.invoke` 会把主进程的错误包一层
 * `Error invoking remote method 'ppt:prepare': Error: 真正的说明`。
 * 前半截是给开发看的，摆在界面上很吓人，而且会把真正有用的说明挤到后面去。
 * 主进程里的报错本来就是写给用户看的中文，这里只负责把包装剥掉。
 */
export function readableError(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e)
  return raw
    .replace(/^Error invoking remote method '[^']*':\s*/, '')
    .replace(/^Error:\s*/, '')
    .trim()
}
