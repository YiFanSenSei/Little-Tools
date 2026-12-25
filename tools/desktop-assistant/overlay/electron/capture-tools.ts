import { BrowserWindow, ipcMain, nativeImage, screen } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import type { CaptureStore } from './capture-store.mjs'
import { recognize } from './capture-ocr.mjs'

const pinPage = `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>桌面助手 · 贴图</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#171c25;color:white;font:12px "Microsoft YaHei",sans-serif;overflow:hidden}
main{margin:6px;height:calc(100vh - 12px);-webkit-app-region:drag;display:flex;align-items:center;justify-content:center}
img{width:100%;height:100%;object-fit:contain;pointer-events:none}button{-webkit-app-region:no-drag;position:fixed;right:6px;top:6px;background:#14171dcf;color:white;border:none;border-radius:6px;cursor:pointer;padding:6px 10px;opacity:0;transition:opacity .15s}
body:hover button,button:focus-visible{opacity:1}
</style></head><body><main title="拖动图片移动，拖动边缘缩放，按 Esc 关闭"><img alt="正在读取原图"></main><button aria-label="关闭贴图">关闭 ×</button></body></html>`

export function registerCaptureTools(store: CaptureStore, saved: (id:string) => void, problem:(s:string)=>void) {
  const pins = new Map<BrowserWindow,string>()
  let recognizing = false
  ipcMain.handle('captures-ocr', async (_event, id:string) => {
    if (recognizing) throw new Error('上一张图片正在识别，请稍等。')
    recognizing = true
    try { return await recognize(store.imagePath(id)) }
    finally { recognizing = false }
  })
  ipcMain.handle('captures-pin', async (_event, id:string) => {
    const record = store.records.find(item => item.id === id && !item.deletedAt)
    if (!record || !existsSync(store.imagePath(id))) throw new Error('没有找到这张原图。')
    for (const [window, item] of pins) {
      if (item === id && !window.isDestroyed()) { window.show(); window.focus(); return true }
    }
    if (pins.size >= 12) throw new Error('最多同时贴 12 张，请先关闭几张。')
    const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    const scale = Math.min(1, area.width * .6 / record.width, area.height * .65 / record.height)
    const width = Math.max(160, Math.round(record.width * scale) + 12)
    const height = Math.max(95, Math.round(record.height * scale) + 12)
    const pin = new BrowserWindow({
      width, height, minWidth: 120, minHeight: 80, show: false, frame: false, alwaysOnTop: true,
      backgroundColor: '#171c25', resizable: true, maximizable: false, fullscreenable: false,
      webPreferences: { preload: join(__dirname,'preload.js'), additionalArguments:['--capture-pin'],
        sandbox:true, nodeIntegration:false, contextIsolation:true }
    })
    pins.set(pin, id)
    pin.webContents.setWindowOpenHandler(() => ({action:'deny'}))
    pin.webContents.on('will-navigate', event => event.preventDefault())
    pin.webContents.on('before-input-event', (event, input) => {
      if (input.key === 'Escape') { event.preventDefault(); pin.close() }
    })
    pin.on('closed', () => pins.delete(pin))
    try {
      await pin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(pinPage))
      if (!pin.isDestroyed()) pin.show()
      return true
    } catch {
      if (!pin.isDestroyed()) pin.destroy()
      throw new Error('无法打开贴图。')
    }
  })
  ipcMain.handle('capture-pin-data', async event => {
    const pin = BrowserWindow.fromWebContents(event.sender)
    const id = pin && pins.get(pin)
    if (!id) throw new Error('无效的贴图窗口。')
    return 'data:image/png;base64,' + (await store.image(id)).toString('base64')
  })
  ipcMain.on('captures-drag', (event, ids: string[]) => {
    if (!Array.isArray(ids) || ids.length > 48 || ids.length < 1) return
    try {
      const files = [...new Set(ids)].map(id => {
        if (!store.records.some(r => r.id === id && !r.deletedAt)) throw new Error()
        const path = store.imagePath(id)
        if (!existsSync(path)) throw new Error()
        return path
      })
      const icon = nativeImage.createFromBitmap(Buffer.alloc(32 * 32 * 4, Buffer.from([146, 208, 83, 255])), {width:32,height:32})
      event.sender.startDrag({ file: files[0], files, icon })
    } catch { problem('无法拖出，请检查原图是否还在，或使用批量导出。') }
  })
  ipcMain.handle('captures-derived', async (_event, data: string, stitched:boolean) => {
    if (typeof data !== 'string' || data.length > 72 * 1024 ** 2 || !data.startsWith('data:image/png;base64,')) throw new Error('图片过大或格式无效。')
    const buffer = Buffer.from(data.slice(22), 'base64')
    if (buffer.length < 33 || buffer.subarray(0,8).toString('hex') !== '89504e470d0a1a0a') throw new Error('无效的图片格式。')
    const width = buffer.readUInt32BE(16), height = buffer.readUInt32BE(20)
    if (Math.max(width, height) > 30000 || width * height > 32000000) throw new Error('请减少拼接张数或先裁剪图片。')
    const image = nativeImage.createFromBuffer(buffer)
    if (image.isEmpty()) throw new Error('无法读取编辑后的图片。')
    const scale = Math.min(320 / width, 200 / height, 1)
    const thumbnail = image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }).toDataURL()
    const record = await store.add(buffer, thumbnail, image.getSize(), stitched ? '拼接' : '编辑')
    saved(record.id)
    return record.id
  })
}
