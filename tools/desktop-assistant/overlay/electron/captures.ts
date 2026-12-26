import { makeBasket, makeTextIndex, normalizeLabels } from './library-kit.mjs'
import { configureOcr, recognize, stopOcr } from './capture-ocr.mjs'
import { readClipboardImage, writeClipboardImage } from './clipboard-images'
import { app, globalShortcut, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { join } from 'node:path'
import { registerCaptureTools } from './capture-tools'
import { CaptureStore, validateSettings, privacyPaused, type CaptureState } from './capture-store.mjs'
import { createCollector } from './capture-collector.mjs'
import { createClipboardRevision } from './clipboard-revision.mjs'
import { EventEmitter } from 'node:events'
type CaptureEvent =
  | { kind: 'captured'; id: string }
  | { kind: 'changed' }
  | { kind: 'favorite' }
  | { kind: 'problem'; message: string }
const events = new EventEmitter()
let snipping: () => Promise<boolean> = async () => {
  if (process.platform !== 'win32') throw new Error('请使用当前系统截图快捷键')
  await shell.openExternal('ms-screenclip:')
  return true
}
export function setSnippingHandler(handler: () => Promise<boolean>) {
  snipping = handler
}
export function onCaptureEvent(listener: (event: CaptureEvent) => void) {
  events.on('activity', listener)
  return () => {
    events.off('activity', listener)
  }
}

type Settings = CaptureState['settings']
const recentKey = 'CommandOrControl+Shift+Space'
let showRecent: (() => void) | undefined
let store: CaptureStore
let basket: ReturnType<typeof makeBasket>
let textIndex: ReturnType<typeof makeTextIndex>
let navigate: (target: {
  compose?: string[]
  id?: string
  edit?: boolean
  ocr?: boolean
  nonce: number
}) => void = () => {}
export function onLibraryTarget(handler: typeof navigate) {
  navigate = handler
}
function changed() {
  for (const win of BrowserWindow.getAllWindows())
    if (!win.isDestroyed()) win.webContents.send('library-change')
}
export function isCapturePaused() {
  return !store || privacyPaused(store.settings)
}
export function storageRatio() {
  return store.records.reduce((n, r) => n + r.bytes, 0) / store.maxBytes
}
export function recentBurst() {
  const entries = store.records.filter(r => !r.deletedAt).slice(0, 48)
  const first = entries.findIndex((r, i) => i > 0 && entries[i - 1].timestamp - r.timestamp > 120000)
  return entries
    .slice(0, first < 0 ? entries.length : first)
    .map(r => r.id)
    .reverse()
}
async function copy(id: string) {
  const image = nativeImage.createFromBuffer(await store.image(id))
  if (image.isEmpty()) throw new Error('原图无法读取')
  collector.ownCopy(image)
  await writeClipboardImage(image)
  return true
}
async function prune() {
  basket?.prune()
  try {
    await textIndex?.prune()
  } catch {
    problem('部分文字索引无法移除，请检查权限并清空索引。')
  }
}
let dropping = false
export async function handlePetDrop(raw: unknown, shelf?: () => Promise<string>) {
  if (dropping || privacyPaused(store.settings)) throw Error('忙碌或隐私暂停中，稍后再试。')
  if (!(raw instanceof Uint8Array) || !raw.length || raw.length > 16 * 1024 ** 2)
    throw Error('请拖入 16 MB 以内的 PNG 或 JPG 图片。')
  dropping = true
  try {
    const image = nativeImage.createFromBuffer(Buffer.from(raw))
    const { width, height } = image.getSize()
    if (image.isEmpty() || !width || !height || width * height > 32_000_000)
      throw Error('图片过大或无法读取。')
    const result = await dialog.showMessageBox({
      type: 'question',
      title: '桌面助手',
      buttons: ['识别文字', '标注', '压缩 JPG', '取消', ...(shelf ? ['放到中转站'] : [])],
      cancelId: 3,
      defaultId: 3,
      message: '怎样处理拖入的图片？',
      detail: '识别与标注会先将图片保存到本机截图库。压缩只另存副本。',
    })
    if (result.response === 3 || privacyPaused(store.settings)) return ''
    if (result.response === 4 && shelf) return shelf()
    if (result.response === 2) {
      const dest = await dialog.showSaveDialog({
        title: '保存压缩副本',
        defaultPath: '已压缩-' + Date.now() + '.jpg',
        filters: [{ name: 'JPEG', extensions: ['jpg'] }],
      })
      if (dest.canceled || !dest.filePath) return ''
      const { writeFile } = await import('node:fs/promises')
      await writeFile(dest.filePath, image.toJPEG(78), { flag: 'wx' }).catch(() => {
        throw Error('无法保存，请选择新的文件名。')
      })
      return '压缩副本已另存'
    }
    const png = image.toPNG(),
      record = await store.add(png, previewFromOriginal(png), { width, height }, '拖入图片')
    notify()
    navigate({ id: record.id, ocr: result.response === 0, edit: result.response === 1, nonce: Date.now() })
    return '图片已收好'
  } finally {
    dropping = false
  }
}
export function openBasket() {
  const compose = basket.state().ids
  if (compose.length < 2 || compose.length > 24) throw new Error('请选择 2 至 24 张图片拼接。')
  navigate({ compose, nonce: Date.now() })
}
export function stageBurst() {
  basket.set(recentBurst())
  return basket.state()
}
let collector: ReturnType<typeof createCollector>
const revision = createClipboardRevision()
let lastFallback = 0
let suspended = false
let textResumed = () => {}
let message = '',
  monitor: ReturnType<typeof setInterval> | null = null
let maintenance: ReturnType<typeof setInterval> | null = null
let resuming = false,
  configuring = Promise.resolve()
function notify() {
  for (const win of BrowserWindow.getAllWindows())
    if (!win.isDestroyed()) win.webContents.send('captures-changed')
  events.emit('activity', { kind: 'changed' })
}
function errorText(e: unknown) {
  return e instanceof Error ? e.message : '操作失败，请检查本机磁盘空间和权限。'
}
function problem(e: unknown) {
  message = typeof e === 'string' ? e : errorText(e)
  events.emit('activity', { kind: 'problem', message })
  notify()
}
function saved(id: string) {
  message = '新截图已收纳'
  events.emit('activity', { kind: 'captured', id })
}
export const availableCaptures = () => new Set(store.records.filter(r=>!r.deletedAt).map(r=>r.id))
export function captureTitle(id:string) {
  return store.records.find(r=>r.id===id&&!r.deletedAt)?.title
}
export function activeCapture(id:string) {
  if (isCapturePaused() || !store.records.some(r=>r.id===id&&!r.deletedAt)) throw Error('已暂停或截图已移除。')
  return store.imagePath(id)
}
export function capturesState() {
  return { ...store.state(), message }
}
export function capturesSummary(since: number) {
  return {
    enabled: store.enabled,
    paused: privacyPaused(store.settings),
    unread: store.records.reduce((n, r) => n + Number(!r.deletedAt && r.timestamp > since), 0),
  }
}
export function suspendCaptureWork(value: boolean) {
  suspended = value
  collector?.setSuspended(value)
  if (!value) pollCapture()
}
export function captureWorkSuspended() {
  return suspended
}
export function clipboardRevision() {
  return revision.read()
}
export function onTextResumed(handler: () => void) {
  textResumed = handler
}
export async function prepareSnipping() {
  await collector.armOnce()
  return () => collector.cancelOnce()
}
export function registerRecentKey(handler: () => void) {
  showRecent = handler
  if (store.settings.quickKey && !globalShortcut.register(recentKey, handler))
    problem('最近截图快捷键被占用，请释放 Ctrl + Shift + 空格 后重新开启。')
}

function previewFromOriginal(data: Buffer) {
  const image = nativeImage.createFromBuffer(data)
  if (image.isEmpty()) return ''
  const { width, height } = image.getSize()
  const scale = Math.min(320 / width, 200 / height, 1)
  return image
    .resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
    })
    .toDataURL()
}

async function expire() {
  const count = await store.expire()
  if (count) {
    await prune()
    message = '已将 ' + count + ' 张过期截图移入回收站，可随时恢复。'
    notify()
  }
}

function configure(patch: Partial<Settings>, expiry?: number) {
  const pending = configuring.then(async () => {
    const safe = validateSettings(patch)
    const previous = store.settings
    if (expiry && previous.pausedUntil !== expiry) return
    const next = { ...previous, ...safe }
    const resumed = privacyPaused(previous) && !privacyPaused(next)
    if (privacyPaused(previous) && !resumed && (safe.enabled || safe.textEnabled)) {
      throw new Error('隐私暂停仍在生效，请先在截图收纳中恢复。')
    }
    const keyChanged = safe.quickKey !== undefined && !!previous.quickKey !== safe.quickKey
    if (
      keyChanged &&
      safe.quickKey &&
      (!showRecent ||
        globalShortcut.isRegistered(recentKey) ||
        !globalShortcut.register(recentKey, showRecent))
    ) {
      throw new Error('快捷键已被占用，未启用 Ctrl + Shift + 空格。')
    }
    try {
      if (safe.enabled !== undefined || safe.pausedUntil !== undefined) collector.cancelOnce()
      if ((resumed || !previous.enabled) && !next.pausedUntil && next.enabled) await collector.baseline()
      await store.configure(safe)
      if (privacyPaused(next)) {
        basket?.stop()
        textIndex?.stop()
        stopOcr()
      }
    } catch (error) {
      if (keyChanged && safe.quickKey) globalShortcut.unregister(recentKey)
      if (store.warning) {
        textResumed()
        notify()
      }
      throw error
    }
    if (keyChanged && !safe.quickKey) globalShortcut.unregister(recentKey)
    if (resumed || previous.textEnabled !== next.textEnabled || privacyPaused(next)) textResumed()
    message = ''
    notify()
    if (safe.retentionDays || resumed) await expire()
  })
  configuring = pending.catch(() => {})
  return pending.then(() => capturesState())
}

export function setCaptureEnabled(enabled: boolean) {
  return configure({ enabled })
}

export function pollCapture() {
  const until = store.settings.pausedUntil
  if (until && until > 0 && Date.now() >= until && !resuming) {
    resuming = true
    void configure({ pausedUntil: 0 }, until)
      .catch(problem)
      .finally(() => {
        resuming = false
      })
    return
  }
  if (revision.read() === null) {
    if (Date.now() - lastFallback < 1200) return
    lastFallback = Date.now()
  }
  void collector.poll()
}

export async function startCaptures(main: () => BrowserWindow | null) {
  configureOcr(app.isPackaged
    ? join(process.resourcesPath, 'local-ocr', 'worker.cjs')
    : join(__dirname, '..', 'electron', 'ocr', 'worker.cjs'))
  store = new CaptureStore(join(app.getPath('userData'), 'captures'))
  await store.load()
  const shared = { records: () => store.records, notify: changed }
  const key = 'CommandOrControl+Shift+J'
  basket = makeBasket({
    ...shared,
    copy,
    shortcut(enabled, fn) {
      if (!enabled) {
        globalShortcut.unregister(key)
        return true
      }
      try {
        return !!fn && !globalShortcut.isRegistered(key) && globalShortcut.register(key, fn)
      } catch {
        return false
      }
    },
  })
  textIndex = makeTextIndex(store.root, {
    ...shared,
    recognize: (id, signal) => recognize(store.imagePath(id), '', 'auto', signal),
    paused: () => privacyPaused(store.settings),
  })
  await textIndex.load()
  ipcMain.handle('text-index', (_event, action, input) => {
    switch (action) {
      case 'search':
        return textIndex.search(input)
      case 'stop':
        textIndex.stop()
        break
      case 'clear':
        return textIndex.clear().then(() => textIndex.status())
      case 'build':
        if (
          !Array.isArray(input) ||
          !input.length ||
          textIndex.status().running ||
          privacyPaused(store.settings)
        )
          throw new Error('请选择截图，并在恢复收集后再识别。')
        void textIndex.build(input).catch(problem)
        break
      case 'status':
        break
      default:
        throw new Error('无效的搜索请求。')
    }
    return textIndex.status()
  })
  ipcMain.handle('basket', (_event, action, ids) => {
    basket.prune()
    switch (action) {
      case 'set':
        return basket.set(ids)
      case 'next':
      case 'start':
        if (privacyPaused(store.settings)) throw Error('隐私已暂停，请先恢复再连续复制。')
        return basket.advance(action === 'start')
      case 'stop':
        basket.stop()
        break
      case 'latest':
        return stageBurst()
      case 'compose':
        openBasket()
        break
      case 'get':
        break
      default:
        throw new Error('无效的选图请求。')
    }
    return basket.state()
  })
  await revision.start()
  collector = createCollector({
    store,
    readImage: readClipboardImage,
    readRevision: () => revision.read(),
    onChange: notify,
    onError: problem,
    onSaved: record => saved(record.id),
    confirmOnce: async () => {
      const answer = await dialog.showMessageBox({
        type: 'question',
        title: '仅收纳这一张？',
        message: '收集已暂停。刚检测到一张新图片，确认它是你主动截取的图片后再保存。',
        buttons: ['取消', '仅保存这一张'],
        defaultId: 0,
        cancelId: 0,
      })
      return answer.response === 1
    },
  })
  if (store.enabled) {
    try {
      await collector.baseline()
    } catch {
      message = '剪贴板暂时被占用，稍后会重试。'
    }
  }
  monitor = setInterval(pollCapture, 350)
  maintenance = setInterval(() => void expire().catch(problem), 60 * 60 * 1000)
  void expire().catch(problem)
  registerCaptureTools(
    store,
    id => {
      saved(id)
      notify()
    },
    problem,
    main
  )
  ipcMain.handle('captures-get', () => capturesState())
  ipcMain.handle('captures-recent', async () => {
    const { records, total } = store.recent(12)
    const thumbs = await store.thumbnails(
      records.map(record => record.id),
      previewFromOriginal
    )
    return { total, records: records.map(record => ({ ...record, thumbnail: thumbs[record.id] })) }
  })
  ipcMain.handle('captures-thumbnails', (_e, ids: string[]) => store.thumbnails(ids, previewFromOriginal))
  ipcMain.handle('captures-usage', () => store.usage())
  ipcMain.handle('captures-duplicates', () => store.duplicates())
  ipcMain.handle('captures-import', async () => {
    await collector.importCurrent()
    message = '当前图片已导入'
    return capturesState()
  })
  ipcMain.handle('captures-configure', (_e, patch: Partial<Settings>) => configure(patch))
  ipcMain.handle(
    'captures-update',
    async (_e, ids: string[], patch: { title?: string; favorite?: boolean; deletedAt?: number | null }) => {
      const safe: {
        folder?: string
        tags?: string[]
        title?: string
        favorite?: boolean
        deletedAt?: number | null
      } = {}
      if ('folder' in patch) safe.folder = normalizeLabels(patch).folder
      if ('tags' in patch) safe.tags = normalizeLabels(patch).tags
      if (typeof patch.title === 'string') safe.title = patch.title.trim().slice(0, 100) || '未命名截图'
      if (typeof patch.favorite === 'boolean') safe.favorite = patch.favorite
      if (patch.deletedAt === null) safe.deletedAt = null
      else if (typeof patch.deletedAt === 'number') safe.deletedAt = Date.now()
      const starred=safe.favorite===true&&store.records.some(r=>!r.deletedAt&&ids.includes(r.id)&&!r.favorite)
      await store.update(ids, safe)
      if(starred)events.emit('activity',{kind:'favorite'})
      if (safe.deletedAt) await prune()
      notify()
      return capturesState()
    }
  )
  ipcMain.handle(
    'captures-image',
    async (_e, id: string) => 'data:image/png;base64,' + (await store.image(id)).toString('base64')
  )
  ipcMain.handle('captures-copy', (_e, id: string) => copy(id))
  ipcMain.handle('captures-export', async (_e, ids: string[]) => {
    if (!Array.isArray(ids) || ids.length > 10000) throw new Error('无效选择')
    const result = await dialog.showOpenDialog({
      title: '选择导出位置（自动新建截图文件夹）',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled) return null
    return store.export(ids, result.filePaths[0])
  })
  ipcMain.handle('captures-export-legacy', async () => {
    const result = await dialog.showOpenDialog({
      title: '选择本机位置，新建 0.6 版截图库副本',
      properties: ['openDirectory', 'createDirectory'],
    })
    if (result.canceled || !result.filePaths.length) return null
    return store.exportLegacy(result.filePaths[0], previewFromOriginal)
  })
  ipcMain.handle('captures-folder', () => shell.openPath(store.root))
  ipcMain.handle('captures-empty-trash', async () => {
    const choice = await dialog.showMessageBox({
      type: 'warning',
      title: '永久清空截图回收站',
      message: '将永久删除回收站中的原图，无法撤销。',
      buttons: ['取消', '永久删除'],
      defaultId: 0,
      cancelId: 0,
    })
    if (choice.response === 1) {
      try {
        await store.emptyTrash()
        await prune()
      } finally {
        notify()
      }
    }
    return capturesState()
  })
  ipcMain.handle('captures-snipping', () => snipping())
  ipcMain.handle('captures-topmost', (_e, enabled: boolean) => {
    const win = BrowserWindow.getFocusedWindow()
    win?.setAlwaysOnTop(enabled === true)
    return win?.isAlwaysOnTop() || false
  })
}
export function textHistoryEnabled() {
  return store?.settings.textEnabled === true && !privacyPaused(store.settings)
}
export function stopCaptures() {
  stopOcr()
  basket?.stop()
  textIndex?.stop()
  if (monitor) clearInterval(monitor)
  if (maintenance) clearInterval(maintenance)
  revision.stop()
}
