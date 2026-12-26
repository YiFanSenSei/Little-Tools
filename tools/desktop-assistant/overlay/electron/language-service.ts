import { app, ipcMain, net, type BrowserWindow } from 'electron'
import { mkdir, writeFile, unlink, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { isCapturePaused, onCaptureEvent } from './captures'
import { recognize, type OcrMode } from './capture-ocr.mjs'
import { detectOutput } from './media-rules.mjs'
import { checkLanguages, installLanguage, loadLanguage, removeLanguage, languages } from './languages.mjs'

export function registerLanguage(main: () => BrowserWindow | null) {
  const root = app.getPath('userData')
  const temp = join(root, 'ocr-transient')
  let downloading: AbortController | undefined, reading: AbortController | undefined
  const cleanup = mkdir(temp, { recursive: true })
    .then(async () => {
      const files = await readdir(temp)
      await Promise.all(
        files
          .filter((f) => /^[a-f0-9-]{36}\.png$/.test(f))
          .map((file) => unlink(join(temp, file)).catch(() => {}))
      )
    })
    .catch(() => {})
  function authorize(event: Electron.IpcMainInvokeEvent) {
    if (
      event.sender !== main()?.webContents ||
      event.senderFrame !== event.sender.mainFrame ||
      isCapturePaused()
    )
      throw Error('隐私已暂停或窗口已关闭。')
  }
  app.on('before-quit', () => downloading?.abort())
  onCaptureEvent(() => {
    if (isCapturePaused()) {
      downloading?.abort()
      reading?.abort()
    }
  })
  ipcMain.handle('language', async (event, action: string, id: string) => {
    authorize(event)
    if (action === 'status') return checkLanguages(root)
    if (action === 'cancel') {
      downloading?.abort()
      return checkLanguages(root)
    }
    if (downloading || !languages.includes(id)) throw Error('已有下载任务或语言不支持。')
    if (action === 'load') {
      const files = await loadLanguage(root, id)
      authorize(event)
      return files
    }
    if (action === 'remove') await removeLanguage(root, id)
    else if (action === 'install') {
      const controller = new AbortController()
      downloading = controller
      const timer = setTimeout(() => controller.abort(), 45 * 60000)
      const progress = (done: number, total: number) => {
        if (event.sender.isDestroyed()) controller.abort()
        else event.sender.send('language-progress', done, total)
      }
      try {
        await installLanguage(root, id, {
          signal: controller.signal,
          progress,
          fallbackFetch: (url, options) => net.fetch(url as string, options),
        })
      } catch (e) {
        if (controller.signal.aborted) throw Error('语言包下载已取消或超时，已验证文件保留。')
        if (e instanceof Error && /[\u4e00-\u9fff]/.test(e.message)) throw e
        throw Error('无法下载语言包，请检查 Mozilla 附件站点连接和磁盘空间后重试。')
      } finally {
        clearTimeout(timer)
        downloading = undefined
      }
    } else throw Error('未知操作。')
    return checkLanguages(root)
  })
  ipcMain.handle('work-ocr-cancel', (event) => {
    authorize(event)
    reading?.abort()
  })
  ipcMain.handle('work-ocr', async (event, data: Uint8Array, lang: string, mode?: OcrMode) => {
    authorize(event)
    if (reading || !detectOutput(data, 'png') || data.length > 48 * 1024 ** 2 || data.length < 33)
      throw Error('请等待上次识字完成，或选择更小的 PNG 图片。')
    const meta = Buffer.from(data.subarray(16, 24))
    if (meta.readUInt32BE(0) * meta.readUInt32BE(4) > 32000000) throw Error('图片过大，请先裁剪。')
    const file = join(temp, randomUUID() + '.png')
    const controller = (reading = new AbortController())
    try {
      await cleanup
      authorize(event)
      try {
        await writeFile(file, data, { flag: 'wx' })
      } catch {
        throw Error('无法创建识字临时文件，请检查本机空间和权限。')
      }
      const { text, language, engine, fallback, uncertain } = await recognize(
        file,
        lang === 'en-zh' ? 'en-US' : lang === 'zh-en' ? 'zh-Hans-CN' : '',
        mode,
        controller.signal
      )
      authorize(event)
      return { text, language, engine, fallback, uncertain }
    } finally {
      await unlink(file).catch(() => {})
      reading = undefined
    }
  })
}
