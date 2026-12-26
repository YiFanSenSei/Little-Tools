import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { constants } from 'node:fs'
import { join, parse } from 'node:path'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import {
  activeCapture,
  captureTitle,
  availableCaptures,
  handlePetDrop,
  isCapturePaused,
  onCaptureEvent,
} from './captures'
import { isPetSender, petNotice, workPet } from './pet'
import { captureGroups, checkSelection, nativeNames, transferMode, type FileInfo } from './workspace.mjs'
import { reference, checkedPath, bytesFor, takeTicket, ticket, clearOnPause, type ItemRef } from './delivery'
import type { MainTarget } from '../src/types'
import { detectOutput, exportTypes } from './media-rules.mjs'
import { registerLanguage } from './language-service'
import { registerFocus } from './focus-timer'
import { approved } from './tool-policy.mjs'

type Host = () => BrowserWindow | null
type Sender = Electron.IpcMainInvokeEvent | Electron.IpcMainEvent
export function mainOnly(event: Sender, main: Host) {
  const win = main()
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== event.sender.mainFrame
  )
    throw Error('请从桌面助手操作。')
  return win
}
export function requireReady() {
  if (isCapturePaused()) throw Error('隐私暂停中，请先恢复。')
}
async function copyUnique(item: ItemRef, dir: string) {
  const path = await checkedPath(item)
  const { name, ext } = parse(item.name)
  for (let n = 0; n < 1000; n++) {
    requireReady()
    try {
      await copyFile(path, join(dir, n ? name + ' (' + n + ')' + ext : item.name), constants.COPYFILE_EXCL)
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') break
    }
  }
  throw Error('复制失败，请检查目标目录的空间和权限。')
}
export function registerWorkspace(main: Host, navigate: (t: MainTarget) => void) {
  const groups = captureGroups(app.getPath('userData'), availableCaptures)
  const shelf = new Map<string, ItemRef>()
  const notify = (message = '') => {
    const win = main()
    if (win && !win.isDestroyed()) win.webContents.send('shelf-change', message)
  }
  ipcMain.handle('work-privacy', event => {
    mainOnly(event, main)
    return isCapturePaused()
  })
  clearOnPause()
  let paused = isCapturePaused()
  onCaptureEvent(() => {
    if (paused !== isCapturePaused()) {
      paused = isCapturePaused()
      const win = main()
      if (win && !win.isDestroyed()) win.webContents.send('work-privacy', paused)
      notify(paused ? '隐私暂停中' : '已恢复中转站')
    }
  })
  function open(toolId: string, token?: string) {
    if (
      !Object.hasOwnProperty.call(nativeNames, toolId) &&
      !approved(toolId) &&
      !['launcher', 'clipboard', 'file-search', 'notes'].includes(toolId)
    )
      throw Error('没有这个工具。')
    navigate({ tools: true, toolId, ticket: token, nonce: Date.now() })
  }
  registerLanguage(main)
  registerFocus(main, () => open('tomato'))
  function selected(ids: string[]) {
    return checkSelection(ids, new Set(shelf.keys()), 100).map(id => shelf.get(id)!)
  }
  function add(items: ItemRef[]) {
    requireReady()
    const combined = new Map([...shelf.values()].map(i => [i.path, i]))
    for (const item of items) {
      const initial = combined.get(item.path)
      combined.set(
        item.path,
        initial ? { ...item, id: initial.id, capture: item.capture || initial.capture } : item
      )
    }
    if (combined.size > 100) throw Error('中转站最多放 100 项，请先移除一些。')
    const count = combined.size - shelf.size
    shelf.clear()
    for (const row of combined.values()) shelf.set(row.id, row)
    notify()
    return count ? '中转站新增 ' + count + ' 项' : '文件已在中转站'
  }
  async function files(paths: string[]) {
    if (
      !Array.isArray(paths) ||
      paths.length > 100 ||
      !paths.length ||
      paths.some(p => typeof p !== 'string' || !p)
    )
      throw Error('请从资源管理器拖入 1 至 100 个文件。')
    return Promise.all(paths.map(p => reference(p)))
  }
  ipcMain.handle('file-drop', async (event, paths: string[], shortcut: boolean) => {
    const viaPet = isPetSender(event.sender) && event.senderFrame === event.sender.mainFrame
    if (!viaPet) mainOnly(event, main)
    try {
      requireReady()
      const items = await files(paths)
      let result = ''
      const first = items[0]
      if (
        viaPet &&
        !shortcut &&
        items.length === 1 &&
        /\.(jpg|jpeg|png)$/i.test(first.name) &&
        first.size <= 16 * 1024 ** 2
      ) {
        result = await handlePetDrop(await readFile(await checkedPath(first)), async () => {
          const message = add(items)
          open('file-shelf')
          return message
        })
      } else {
        result = add(items)
        if (viaPet && !shortcut) open('file-shelf')
      }
      if (viaPet && result) petNotice(result)
      return result
    } catch (e) {
      if (!viaPet) throw e
      petNotice(e instanceof Error && !('code' in e) ? e.message : '文件未能放入，请检查是否可读。')
      return ''
    }
  })
  ipcMain.handle('capture-groups', (event, action, input) => {
    mainOnly(event, main)
    requireReady()
    return groups(action, input)
  })
  ipcMain.handle('search-capture', (event, id: string) => {
    mainOnly(event, main)
    activeCapture(id)
    navigate({ id, nonce: Date.now() })
  })
  ipcMain.handle('work-open', (event, id) => {
    mainOnly(event, main)
    open(id)
  })
  ipcMain.handle('handoff', async (event, source: string, ids: string[], target: string) => {
    mainOnly(event, main)
    requireReady()
    const items =
      source === 'shelf'
        ? selected(ids)
        : await Promise.all(
            checkSelection(ids, availableCaptures()).map(id => reference(activeCapture(id), id))
          )
    await Promise.all(items.map(checkedPath))
    requireReady()
    transferMode(target, items)
    if (target === 'file-shelf') {
      add(items)
      open(target)
    } else open(target, ticket(target, items))
  })
  ipcMain.handle('work-save', async (event, format: string, data: Uint8Array) => {
    const win = mainOnly(event, main)
    requireReady()
    if (!Object.values(exportTypes).flat().includes(format) || !detectOutput(data, format))
      throw Error('输出格式或大小无效。')
    const dest = await dialog.showSaveDialog(win, {
      title: '导出新副本',
      defaultPath: '转换结果-' + Date.now() + '.' + format,
      filters: [{ name: format.toUpperCase(), extensions: [format] }],
    })
    if (dest.canceled || !dest.filePath) return false
    requireReady()
    if (!dest.filePath.toLowerCase().endsWith('.' + format)) throw Error('请使用正确的文件扩展名。')
    try {
      await writeFile(dest.filePath, data, { flag: 'wx' })
    } catch {
      throw Error('请用新文件名并检查空间和权限，原文件不会覆盖。')
    }
    workPet('done', '处理完成，已另存副本。')
    return true
  })
  ipcMain.handle('image-inbox', async (event, target: string, key: string) => {
    mainOnly(event, main)
    if (!['cutout', 'screen-text', 'color-pick', 'media-lab'].includes(target))
      throw Error('请选择图片工具。')
    const [item] = takeTicket(target, key)
    const file = await bytesFor(item)
    const label = item.capture
      ? '截图库 · ' + (captureTitle(item.capture) || '截图')
      : '中转站 · ' + item.name
    return { ...file, label }
  })
  ipcMain.handle('shelf', async (event, action: string, ids: string[]) => {
    const win = mainOnly(event, main)
    if (action === 'clear') {
      shelf.clear()
      notify()
      return '已清空，原件未改动'
    }
    if (action === 'remove') {
      for (const item of selected(ids)) shelf.delete(item.id)
      notify()
      return '已移除，原件未改动'
    }
    if (action === 'list') {
      if (isCapturePaused()) return []
      const rows = await Promise.all(
        [...shelf.values()].map(async item => {
          const info: FileInfo = {
            id: item.id,
            name: item.name,
            kind: item.kind,
            size: item.size,
            source: item.capture ? '截图库' : '文件',
          }
          try {
            await checkedPath(item)
            if (item.capture) {
              info.previewId = item.capture
              info.label = captureTitle(item.capture)
            }
          } catch {
            info.missing = true
          }
          return info
        })
      )
      return isCapturePaused() ? [] : rows
    }
    requireReady()
    if (action === 'pick') {
      const answer = await dialog.showOpenDialog(win, {
        properties: ['openFile', 'multiSelections'],
        title: '放到中转站',
      })
      if (answer.canceled) return ''
      return add(await files(answer.filePaths))
    }
    const items = selected(ids)
    if (action === 'show') {
      const file = await checkedPath(items[0])
      requireReady()
      shell.showItemInFolder(file)
      return ''
    }
    if (action === 'copy') {
      const dir = await dialog.showOpenDialog(win, {
        title: '复制到文件夹，重名文件自动编号',
        properties: ['openDirectory', 'createDirectory'],
      })
      if (dir.canceled || !dir.filePaths[0]) return ''
      let count = 0
      for (const row of items) {
        if (isCapturePaused()) break
        try {
          await copyUnique(row, dir.filePaths[0])
          count++
        } catch {
          /* Report partial copies without disclosing paths. */
        }
      }
      return (
        '已复制 ' +
        count +
        ' / ' +
        items.length +
        ' 项' +
        (count === items.length ? '' : '，请检查失效项、空间和目标权限。')
      )
    }
    throw Error('此操作不可用。')
  })
  ipcMain.on('shelf-drag', (event, ids: string[]) => {
    void (async () => {
      mainOnly(event, main)
      requireReady()
      const paths = await Promise.all(selected(ids).map(checkedPath))
      requireReady()
      const icon = nativeImage.createFromBitmap(Buffer.alloc(32 * 32 * 4, Buffer.from([244, 154, 45, 255])), {
        width: 32,
        height: 32,
      })
      event.sender.startDrag({ file: paths[0], files: paths, icon })
    })().catch(() => notify('不能拖出，请检查失效文件或使用「复制到」。'))
  })
}
