import { app, BrowserWindow, desktopCapturer, globalShortcut, ipcMain, screen } from 'electron'
import { join } from 'node:path'
import { isCapturePaused, onCaptureEvent } from './captures'
import { suspendPetWindows } from './pet'
import { validRect, maxPixels } from './scroll-match.mjs'
import { scrollWheel } from './scroll-wheel'
import { detectOutput } from './media-rules.mjs'
import type { Region, RegionResult } from '../src/types'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
async function shot(display: Electron.Display) {
  const width = Math.round(display.bounds.width * display.scaleFactor)
  const height = Math.round(display.bounds.height * display.scaleFactor)
  if (width * height > 40000000) throw Error('显示器分辨率过大，请降低分辨率。')
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } })
  const source =
    sources.find(s => s.display_id === String(display.id)) ||
    (sources.length === 1 && screen.getAllDisplays().length === 1 ? sources[0] : undefined)
  if (!source || source.thumbnail.isEmpty()) throw Error('无法读取当前显示器，请检查系统捕获权限。')
  return source.thumbnail
}
function scale(rect: Region, image: Electron.NativeImage, bounds: Region) {
  const { width, height } = image.getSize(),
    sx = width / bounds.width,
    sy = height / bounds.height
  const x = Math.floor(rect.x * sx),
    y = Math.floor(rect.y * sy)
  return {
    x,
    y,
    width: Math.max(1, Math.min(width - x, Math.round(rect.width * sx))),
    height: Math.max(1, Math.min(height - y, Math.round(rect.height * sy))),
  }
}
type Session = {
  mode: string
  auto: boolean
  display: Electron.Display
  win: BrowserWindow
  initial?: Electron.NativeImage
  parent: BrowserWindow
  restoreMain: boolean
  resumePet: () => void
  reply: (data: RegionResult | null) => void
  fail: (error: Error) => void
  limit?: ReturnType<typeof setTimeout>
  wheel?: ReturnType<typeof scrollWheel>
  rect?: Region
  crop?: Region
  escape?: boolean
  stopping?: boolean
  busy?: boolean
  last: number
  frames: number
  started?: number
}
export function registerRegions(main: () => BrowserWindow | null) {
  let active: Session | undefined,
    quitting = false
  function end(s: Session, value: RegionResult | null = null, reason = '') {
    if (active !== s) return
    active = undefined
    clearTimeout(s.limit)
    if (s.escape) globalShortcut.unregister('Escape')
    s.wheel?.close()
    s.initial = undefined
    if (!s.win.isDestroyed()) s.win.destroy()
    if (!quitting) {
      s.resumePet()
      if (s.restoreMain && !s.parent.isDestroyed()) s.parent.show()
    }
    if (reason) s.fail(Error(reason))
    else s.reply(value)
  }
  function owner(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
    const s = active
    if (
      !s ||
      s.win.isDestroyed() ||
      event.sender !== s.win.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      isCapturePaused()
    )
      throw Error('选区已关闭。')
    return s
  }
  function stop(s: Session) {
    if (active !== s || s.stopping) return
    s.stopping = true
    s.wheel?.close()
    clearTimeout(s.limit)
    s.limit = setTimeout(() => end(s, null, '处理超时，请缩短截图长度。'), 15000)
    if (!s.win.isDestroyed()) s.win.webContents.send('region-stop')
  }
  app.on('before-quit', () => {
    quitting = true
    if (active) end(active)
  })
  onCaptureEvent(() => {
    if (active && isCapturePaused()) end(active)
  })
  const screenChanged = () => {
    if (active) end(active, null, '显示器设置已改变，请重新选区。')
  }
  screen.on('display-removed', screenChanged)
  screen.on('display-metrics-changed', screenChanged)
  ipcMain.handle('work-region', async (event, mode: string, auto: boolean) => {
    const parent = main()
    if (
      !parent ||
      parent.webContents !== event.sender ||
      event.senderFrame !== event.sender.mainFrame ||
      !['text', 'color', 'long'].includes(mode) ||
      active ||
      isCapturePaused()
    )
      throw Error('当前正在选区或隐私已暂停，请恢复后再试。')
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const win = new BrowserWindow({
      ...display.bounds,
      frame: false,
      show: false,
      transparent: true,
      resizable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      hasShadow: false,
      backgroundColor: '#00000000',
      webPreferences: {
        partition: 'assistant-region',
        preload: join(__dirname, 'preload.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        additionalArguments: ['--crop-window'],
      },
    })
    const resumePet = suspendPetWindows()
    const restoreMain = parent.isVisible()
    parent.hide()
    return new Promise<RegionResult | null>((reply, fail) => {
      const s: Session = {
        mode,
        auto: auto === true,
        display,
        win,
        parent,
        reply,
        fail,
        restoreMain,
        resumePet,
        last: 0,
        frames: 0,
      }
      active = s
      win.on('closed', () => end(s))
      const shut = () => end(s)
      parent.once('closed', shut)
      win.once('closed', () => parent.removeListener('closed', shut))
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
      win.webContents.on('will-navigate', e => e.preventDefault())
      win.webContents.on('render-process-gone', () => end(s, null, '选区进程已关闭。'))
      win.webContents.on('before-input-event', (_e, input) => {
        if (input.key === 'Escape' && !s.rect) end(s)
      })
      s.limit = setTimeout(() => end(s, null, '选区超时，请重新开始。'), 120000)
      void (async () => {
        await wait(260)
        if (active !== s) return
        const first = await shot(display)
        if (active !== s) return
        s.initial = first
        const view = 'region'
        if (process.env.VITE_DEV_SERVER_URL)
          await win.loadURL(process.env.VITE_DEV_SERVER_URL + '?view=' + view)
        else await win.loadFile(join(__dirname, '../dist/index.html'), { query: { view } })
        if (active !== s) return
        win.setBounds(display.bounds)
        win.show()
        win.focus()
      })().catch(() => end(s, null, '无法获取屏幕，请检查当前显示器与捕获权限。'))
    })
  })
  ipcMain.handle('region-start', event => {
    const s = owner(event)
    if (!s.initial || s.rect) throw Error('没有可用的画面。')
    return { mode: s.mode, image: s.initial.toPNG(), automatic: s.auto }
  })
  ipcMain.on('region-close', event => {
    if (active && active.win.webContents === event.sender) end(active)
  })
  ipcMain.handle('region-crop', async (event, rect: Region) => {
    const s = owner(event),
      bounds = s.display.bounds
    if (s.rect || !s.initial || !validRect(rect, bounds, s.mode))
      throw Error('选区太小或超出当前屏幕，请重新框选。')
    const crop = scale(rect, s.initial, bounds)
    if (s.mode === 'color') {
      const pixel = s.initial.crop({ ...crop, width: 1, height: 1 }).toBitmap()
      return end(s, { color: [pixel[2], pixel[1], pixel[0]] })
    }
    if (crop.width * crop.height > 16000000) throw Error('请缩小选区。')
    if (s.mode === 'text') return end(s, { image: s.initial.crop(crop).toPNG() })
    if (!globalShortcut.register('Escape', () => stop(s)))
      throw Error('Esc 停止键被其他应用占用，未开始滚动。')
    s.escape = true
    s.initial = undefined
    s.rect = rect
    s.crop = crop
    s.started = Date.now()
    const box = { ...rect, x: bounds.x + rect.x, y: bounds.y + rect.y }
    s.wheel = scrollWheel(screen.dipToScreenRect(null, box))
    clearTimeout(s.limit)
    s.limit = setTimeout(() => stop(s), 75000)
    s.win.hide()
    // Where space allows, reserve a small stop strip completely outside the selected pixels.
    const above = rect.y >= 62,
      below = bounds.height - (rect.y + rect.height) >= 62
    if (above || below) {
      s.win.setFocusable(false)
      s.win.setBounds({
        x: bounds.x + Math.floor((bounds.width - 336) / 2),
        y: above ? bounds.y + 6 : bounds.y + bounds.height - 52,
        width: 336,
        height: 46,
      })
      s.win.showInactive()
    }
  })
  ipcMain.handle('region-frame', async (event, step: boolean) => {
    const s = owner(event)
    if (!s.crop || !s.wheel || !s.started || s.busy || step !== !!(s.auto && s.frames))
      throw Error('请重新选择区域。')
    if (s.stopping || s.frames >= 36 || Date.now() - s.started > 74000) return null
    s.busy = true
    try {
      await wait(Math.max(0, 420 - (Date.now() - s.last)))
      if (active !== s || s.stopping || isCapturePaused()) return null
      if (!(await s.wheel.check(step))) throw Error('选区与前台窗口不一致、鼠标已移出或系统限制滚动。')
      if (step) await wait(520)
      if (active !== s || s.stopping || isCapturePaused()) return null
      if (!(await s.wheel.check(false))) throw Error('已切换窗口或鼠标移出选区。')
      const image = await shot(s.display)
      if (active !== s || s.stopping || isCapturePaused() || !(await s.wheel.check(false))) return null
      if (active !== s || s.stopping || isCapturePaused()) return null
      s.frames++
      s.last = Date.now()
      return image.crop(s.crop).toPNG()
    } finally {
      s.busy = false
    }
  })
  ipcMain.handle('region-finish', (event, data: Uint8Array, message: string) => {
    const s = owner(event)
    if (!s.rect || s.mode !== 'long') throw Error('请重新选区。')
    const note = typeof message === 'string' ? message.slice(0, 130) : ''
    if (!detectOutput(data, 'png') || data.length < 33 || data.length > 64 * 1024 ** 2)
      return end(s, null, note || '未采集到可用画面。')
    const buf = Buffer.from(data.subarray(16, 24))
    if (buf.readUInt32BE(0) * buf.readUInt32BE(4) > maxPixels || buf.readUInt32BE(4) > 30000)
      return end(s, null, '画面过大，请分段截取。')
    end(s, { image: data, message: note })
  })
}
