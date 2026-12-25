import { BrowserWindow, screen, dialog, desktopCapturer, ipcMain } from 'electron'
import { isCapturePaused, onCaptureEvent } from './captures'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'

export function registerRecorder(main: () => BrowserWindow | null) {
  let win: BrowserWindow | null = null
  let granted = false
  let watchdog: ReturnType<typeof setTimeout> | null = null
  function limitCapture(overlay: BrowserWindow, ms: number) {
    clearLimit()
    watchdog = setTimeout(() => {
      if (win === overlay && !overlay.isDestroyed()) overlay.destroy()
    }, ms)
  }
  function clearLimit() {
    if (watchdog) clearTimeout(watchdog)
    watchdog = null
  }
  onCaptureEvent(() => {
    if (win && !win.isDestroyed() && isCapturePaused()) win.destroy()
  })
  ipcMain.handle('record-open', async event => {
    const parent = main()
    if (!parent || parent.webContents !== event.sender) throw Error('请从桌面助手主窗口开始录制。')
    if (isCapturePaused()) throw Error('隐私已暂停，请先恢复再开始录屏。')
    if (win && !win.isDestroyed()) {
      win.show()
      win.focus()
      return
    }
    const monitor = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const bounds = monitor.bounds
    const overlay = new BrowserWindow({
      ...bounds,
      frame: false,
      show: false,
      transparent: true,
      resizable: false,
      skipTaskbar: false,
      focusable: true,
      alwaysOnTop: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, 'preload.js'),
        backgroundThrottling: false,
        sandbox: true,
        nodeIntegration: false,
        contextIsolation: true,
        partition: 'record-local',
        additionalArguments: ['--record-window'],
      },
    })
    win = overlay
    granted = false
    overlay.setContentProtection(true)
    overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    overlay.webContents.on('will-navigate', e => e.preventDefault())
    const session = overlay.webContents.session
    session.setDisplayMediaRequestHandler(async (request, callback) => {
      if (
        win !== overlay ||
        overlay.isDestroyed() ||
        isCapturePaused() ||
        !request.userGesture ||
        request.frame !== overlay.webContents.mainFrame ||
        !request.videoRequested ||
        request.audioRequested ||
        granted
      ) {
        callback(null)
        return
      }
      granted = true
      try {
        const screens = await desktopCapturer.getSources({
          types: ['screen'],
          thumbnailSize: { width: 0, height: 0 },
        })
        const source =
          screens.find(item => item.display_id === String(monitor.id)) ||
          (screens.length === 1 && screen.getAllDisplays().length === 1 ? screens[0] : undefined)
        if (!source || isCapturePaused() || overlay.isDestroyed() || win !== overlay) {
          granted = false
          callback(null)
          return
        }
        limitCapture(overlay, 195000)
        callback({ video: source })
      } catch {
        granted = false
        callback(null)
      }
    })
    let restore = false
    overlay.on('closed', () => {
      clearLimit()
      session.setDisplayMediaRequestHandler(null)
      win = null
      granted = false
      if (restore && !parent.isDestroyed()) parent.show()
    })
    try {
      const view = 'recorder'
      if (process.env.VITE_DEV_SERVER_URL)
        await overlay.loadURL(process.env.VITE_DEV_SERVER_URL + '?view=' + view)
      else await overlay.loadFile(join(__dirname, '../dist/index.html'), { query: { view } })
      overlay.setBounds(bounds)
      restore = parent.isVisible()
      parent.hide()
      overlay.show()
    } catch {
      if (!overlay.isDestroyed()) overlay.destroy()
      throw Error('无法打开录制窗口。')
    }
  })
  ipcMain.on('record-control', (event, action, type) => {
    if (!win || win.webContents !== event.sender) return
    if (action === 'close') win.close()
    else if (action === 'ended') clearLimit()
    else if (action === 'rolling' && granted) {
      limitCapture(win, type === 'gif' ? 25000 : 190000)
      const { x, y, width } = screen.getDisplayMatching(win.getBounds()).workArea
      win.setBounds({ x: x + Math.round((width - 360) / 2), y: y + 12, width: 360, height: 68 })
    }
  })
  ipcMain.handle('record-save', async (event, type, data) => {
    if (
      !win ||
      win.webContents !== event.sender ||
      isCapturePaused() ||
      !granted ||
      !['gif', 'mp4'].includes(type) ||
      !(data instanceof Uint8Array) ||
      data.byteLength < 24 ||
      data.byteLength > 240 * 1024 ** 2
    )
      throw Error('录制文件过大或无有效帧，请缩短录制时间。')
    const head = Buffer.from(data.subarray(0, 16))
    if (type === 'gif' ? !head.toString('ascii').startsWith('GIF8') : head.toString('ascii', 4, 8) !== 'ftyp')
      throw Error('编码未成功，请尝试另一种格式。')
    const result = await dialog.showSaveDialog(win, {
      title: '保存录屏',
      defaultPath: '选区录制-' + Date.now() + '.' + type,
      filters: [{ name: type.toUpperCase(), extensions: [type] }],
    })
    if (result.canceled || !result.filePath) return false
    try {
      await writeFile(result.filePath, data, { flag: 'wx' })
      return true
    } catch {
      throw Error('无法写入。请选择另一个新文件名，已有文件不会覆盖。')
    }
  })
}
