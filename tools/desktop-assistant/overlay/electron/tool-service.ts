import { app, dialog, type BrowserWindow } from 'electron'
import { realpath, readFile, writeFile, lstat, unlink, rename } from 'node:fs/promises'
import { join, resolve, isAbsolute } from 'node:path'
import { execFile } from 'node:child_process'
import { bridgeEnvironment } from './pet-bridge'
import { approved, endpoint, checkIdentity, type LocalInfo, type ToolStatus } from './tool-policy.mjs'

const record = () => join(app.getPath('userData'), 'assistant-tools.json')
const match = (a: string, b: string) =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b

async function directory(value: unknown) {
  if (typeof value !== 'string' || !isAbsolute(value) || value.startsWith('\\\\')) return null
  try {
    const root = await realpath(value)
    if (!match(resolve(value), root)) return null
    const script = join(root, 'tools/toolbox/scripts/assistant.mjs')
    const registry = join(root, 'tools.json')
    const manifest = await lstat(registry)
    if (!manifest.isFile() || manifest.size > 262144 || !match(await realpath(script), script)
        || !match(await realpath(registry), registry) || !(await lstat(script)).isFile()) return null
    const entries = JSON.parse(await readFile(registry, 'utf8'))
    if (Array.isArray(entries) && entries.some(i => i?.id === 'toolbox' && i.path === 'tools/toolbox')
        && entries.some(i => approved(i?.id) && i.path === 'tools/' + i.id)) return { root, script }
  } catch { /* the user can select another copy */ }
  return null
}
type Target = NonNullable<Awaited<ReturnType<typeof directory>>>
async function saved(file: string) {
  try {
    const info = await lstat(file)
    if (!info.isFile() || info.size > 32768) return null
    return await directory(JSON.parse(await readFile(file, 'utf8')).root)
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? undefined : null
  }
}
async function locate(): Promise<{ source: ToolStatus['source']; item?: Target }> {
  const current = await saved(record())
  if (current) return { source: 'linked', item: current }
  if (current === null) return { source: 'broken' }
  // Discovery never executes code. Require explicit trust even for an adjacent clone.
  const fromPet = await saved(join(app.getPath('userData'), 'pet-bridge.json'))
  if (fromPet) return { source: 'found', item: fromPet }
  const project = app.isPackaged ? resolve(process.execPath, '../../../..') : app.getAppPath()
  const collection = await directory(resolve(project, '../../../..')) ||
    await directory(resolve(project, '../Little-Tools'))
  return collection ? { source: 'found', item: collection } : { source: 'missing' }
}
export async function sourceState() { return (await locate()).source }

export async function disconnect() {
  await unlink(record()).catch(e => { if (e.code !== 'ENOENT') throw Error('未能解除连接，请检查数据目录。') })
}
let selecting: Promise<Target | undefined> | undefined
export async function connect(win: BrowserWindow, choose = false) {
  if (selecting) return selecting
  const task = async (): Promise<Target | undefined> => {
    const initial = await locate()
    let candidate = initial.item
    if (!choose && initial.source === 'linked') return candidate
    while (!win.isDestroyed()) {
      if (choose || !candidate) {
        const picked = await dialog.showOpenDialog(win, {
          title: '选择包含 tools.json 的 Little-Tools 根目录',
          properties: ['openDirectory'],
        })
        if (picked.canceled) return
        candidate = await directory(picked.filePaths[0]) ?? undefined
        if (!candidate) throw Error('请选择含 tools.json 的新版 Little-Tools 根目录，不能选择单个工具或链接。')
      }
      const selected = await dialog.showMessageBox(win, {
        type: 'question', title: '系统工具', buttons: ['信任并连接', '选择其他目录', '取消'],
        cancelId: 2, defaultId: 2, noLink: true,
        message: '允许桌面助手使用这套本机工具？',
        detail: candidate.root + '\n\n点击工具时会执行该目录内的程序。只连接可信的合集。此操作不会开启局域网分享、周报提醒或传入图库和剪贴板。',
      })
      if (selected.response === 2) return
      if (selected.response === 1) { choose = true; continue }
      if (selected.response !== 0 || win.isDestroyed()) return
      const target = await directory(candidate.root)
      if (!target) throw Error('目录已变更，请重新选择。')
      const file = record()
      await writeFile(file + '.tmp', JSON.stringify({ root: target.root }), { encoding: 'utf8', mode: 0o600 })
      await rename(file + '.tmp', file)
      return target
    }
  }
  selecting = task().finally(() => { selecting = undefined })
  return selecting
}

type Answer = LocalInfo & { error?:string; needsInstall?:boolean; opened?:'browser'|'native'|'manager' }
export async function prepareTool(win: BrowserWindow, id: string, separate: boolean) {
  if (!approved(id) && !(id === 'toolbox' && separate)) throw Error('请选择可用的系统工具。')
  const target = await connect(win)
  if (!target || win.isDestroyed()) return
  const invoke = async (mode: string) => {
    const live = await saved(record())
    if (!live || !match(live.root, target.root)) throw Error('连接已变更，请重新打开。')
    const out = await new Promise<string>((complete, fail) => {
      execFile(process.execPath, [target.script, id, mode], {
        windowsHide: true, cwd: target.root, encoding: 'utf8', maxBuffer: 65536,
        timeout: mode === 'install' ? 345000 : 35000,
        env: bridgeEnvironment(),
      }, (e, text) => e ? fail(Error('运行失败，请检查安装目录，或双击「安装工具箱.cmd」修复。')) : complete(text))
    })
    let info: Answer
    try { info = JSON.parse(out.trim()) } catch { throw Error('工具没有正确响应，请更新本机合集。') }
    if (info?.error) throw Error(String(info.error).slice(0, 230))
    return info
  }
  let info = await invoke(separate ? 'separate' : 'embed')
  if (info?.needsInstall && !win.isDestroyed()) {
    const choice = await dialog.showMessageBox(win, {
      type: 'question', title: '首次使用', message: '需要下载这个工具的依赖',
      detail: '按本机工具内的锁定清单安装到项目目录，可能需要几分钟。', buttons: ['下载并继续', '取消'],
      defaultId: 1, cancelId: 1,
    })
    if (choice.response !== 0 || win.isDestroyed()) return
    info = await invoke('install')
    if (separate) info = await invoke('separate')
  }
  if (win.isDestroyed()) return
  if (separate) {
    if (!['manager', 'native', 'browser'].includes(info?.opened || '')) throw Error('未确认独立窗口启动。')
    return { opened: info.opened, source: target.root }
  }
  const url = endpoint(id, info)
  await verifyTool({ info, url })
  return { info, url, source: target.root }
}

export async function verifyTool({ info, url }: { info: LocalInfo; url: string }) {
  const response = await fetch(url + 'api/health', {
    redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(3000),
  }).catch(() => null)
  if (!response?.ok || !checkIdentity(info, await response.json().catch(() => null)))
    throw Error('本机工具已停止或端口被其他程序占用，请检查后重试。')
}
