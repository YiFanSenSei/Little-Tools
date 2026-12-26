import { app, ipcMain, Notification, powerMonitor, type BrowserWindow } from 'electron'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { freshFocus, restoreFocus, advance, type FocusAction, type FocusState } from './focus.mjs'
import { atomicJSON } from './workspace.mjs'
import { workPet } from './pet'

export function registerFocus(main: () => BrowserWindow | null, open: () => void) {
  const path = join(app.getPath('userData'), 'focus-clock.json')
  let initial: FocusState | undefined, timer: ReturnType<typeof setTimeout> | undefined
  let queue = Promise.resolve()
  function schedule() {
    clearTimeout(timer)
    if (initial?.state === 'running') {
      const delay = Math.max(100, Math.min(initial.deadline - Date.now() + 15, 60000))
      timer = setTimeout(() => void call('status').catch(retry), delay)
    }
  }
  function retry() {
    clearTimeout(timer)
    timer = setTimeout(() => void call('status').catch(retry), 60000)
  }
  async function change(action: FocusAction, input?: { work: number; rest: number }) {
    if (!initial)
      try {
        initial = restoreFocus(JSON.parse(await readFile(path, 'utf8')))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') initial = freshFocus()
        else throw Error('本机番茄钟记录无法读取，未覆盖原件。')
      }
    const { next, ended } = advance(initial, action, Date.now(), input)
    if (action !== 'status' || ended) await atomicJSON(path, next)
    initial = next
    schedule()
    if (ended) {
      const msg = ended === 'work' ? '专注完成！起来活动一下吧。' : '休息结束，可以开始下一轮了。'
      const win = main()
      if (win && !win.isDestroyed()) win.webContents.send('focus-finished', next)
      workPet('focus', msg)
      if (Notification.isSupported())
        try {
          const n = new Notification({ title: '桌面助手 · 番茄钟', body: msg, silent: true })
          n.on('click', open)
          n.show()
        } catch {
          /* The pet and the in-app clock remain available. */
        }
    }
    return next
  }
  function call(action: FocusAction, input?: { work: number; rest: number }) {
    const task = queue.then(() => change(action, input))
    queue = task.then(
      () => {},
      () => {}
    )
    return task
  }
  ipcMain.handle('focus-clock', (event, action, input) => {
    if (event.sender !== main()?.webContents || event.senderFrame !== event.sender.mainFrame)
      throw Error('请从主窗口计时。')
    return call(action, input)
  })
  powerMonitor.on('resume', () => void call('status').catch(() => {}))
  app.on('before-quit', () => clearTimeout(timer))
  void call('status').catch(() => {})
}
