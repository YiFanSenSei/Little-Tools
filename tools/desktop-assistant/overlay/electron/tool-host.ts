import { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell } from 'electron'
import { approved, externalLink, viewBounds, catalog, type LocalInfo } from './tool-policy.mjs'
import { join } from 'node:path'
import { takeTicket, bytesFor } from './delivery'
import { workPet } from './pet'
import { isCapturePaused } from './captures'
import { connect, disconnect, prepareTool, sourceState, verifyTool } from './tool-service'

type Entry = { id: string; view: WebContentsView; url: string; info: LocalInfo; source: string; theme: Theme }
type Slot = { id: string; box: Electron.Rectangle; dark: boolean }
type Theme = 'dark' | 'light'

// Views are distinct top-level documents. They never inherit the main renderer preload.
export function registerToolHost(main: () => BrowserWindow | null) {
  const views = new Map<string, Entry>()
  const pending = new Map<string, Promise<string>>()
  let host: BrowserWindow | null = null, slot: Slot | null = null
  let current: Entry | null = null
  let resetting = false, quitting = false
  const status = async () => ({ source: await sourceState(), open: [...views.keys()] })
  function notify(message = '') {
    if (host && !host.isDestroyed()) host.webContents.send('system-tools-changed', message)
  }
  function hide() {
    if (current && host && !host.isDestroyed()) {
      const { view } = current
      if (!view.webContents.isDestroyed()) {
        view.setVisible(false)
        host.contentView.removeChildView(view)
      }
    }
    current = null
  }
  function close(id: string) {
    const entry = views.get(id)
    if (!entry) return
    views.delete(id)
    if (current === entry) hide()
    if (!entry.view.webContents.isDestroyed()) entry.view.webContents.close({ waitForBeforeUnload: false })
    notify()
  }
  function clear() {
    slot = null
    hide()
    for (const id of [...views.keys()]) close(id)
  }
  function place() {
    const entry = slot && views.get(slot.id)
    const win = host
    if (!entry || !win || win.isDestroyed() || entry.view.webContents.isDestroyed()) return hide()
    const [width, height] = win.getContentSize()
    const rect = viewBounds(slot!.box, width, height, win.webContents.getZoomFactor())
    if (!rect) return hide()
    const view = entry.view
    const theme = slot!.dark ? 'dark' : 'light'
    if (entry.theme !== theme) {
      // Redraw a retained page in place without reloading or discarding the draft.
      entry.theme = theme
      void view.webContents.executeJavaScriptInIsolatedWorld(1001, [{
        code: theme === 'light' ? 'document.documentElement.dataset.assistant="light"'
          : 'document.documentElement.dataset.assistant="dark"',
      }]).catch(() => {})
    }
    if (current !== entry) {
      hide()
      win.contentView.addChildView(view)
      current = entry
      view.setBounds(rect)
      view.setVisible(true)
      if (win.isFocused()) view.webContents.focus()
    } else view.setBounds(rect)
  }
  function bind(win: BrowserWindow) {
    if (host === win) return
    clear()
    host = win
    win.on('resize', place)
    win.webContents.on('before-input-event', (event, input) => {
      if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft' && current) {
        event.preventDefault()
        win.webContents.send('system-tools-back')
      }
    })
    win.on('closed', () => { if (host === win) { host = null; clear() } })
    win.webContents.on('render-process-gone', clear)
    win.webContents.on('did-start-navigation', (_e, _url, inPlace, mainFrame) => {
      if (mainFrame && !inPlace) { slot = null; hide() }
    })
  }
  function authorized(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) {
    const win = main()
    if (!win || win.isDestroyed() || event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame) return null
    bind(win)
    return win
  }
  const inbox = new Set(['image-studio','pdf-kit','lan-drop'])
  async function deliver(id:string,key:string,win:BrowserWindow) {
    const entry=views.get(id)
    if(!entry || !inbox.has(id)) throw Error('该工具无法接收文件。')
    const web=entry.view.webContents
    const ready=()=>!win.isDestroyed() && main()===win && views.get(id)===entry &&
      !web.isDestroyed() && web.getURL().startsWith(entry.url+'?assistant=') && !isCapturePaused()
    await verifyTool(entry)
    // loadURL can complete before asynchronous page setup or PDF initialization.
    for(let i=0;i<120;i++){
      if(!ready())throw Error('页面已更换或隐私已暂停。')
      const mounted=await web.executeJavaScriptInIsolatedWorld(1001,[{
        code:'document.documentElement.getAttribute("data-file-inbox")'
      }])
      if(mounted===id) {
        const items=takeTicket(id,key)
        const data=[]
        for(const item of items) {
          if(!ready())throw Error('交接已中止。')
          data.push(await bytesFor(item))
        }
        if(!ready())throw Error('交接已中止。')
        web.send('tool-delivery',new URL(entry.url).origin,data)
        return
      }
      await new Promise(resolve=>setTimeout(resolve,75))
    }
    throw Error('工具没有准备好接收文件。请更新 Little-Tools 合集，或关闭该页面后重试。')
  }
  function create(id: string, win: BrowserWindow, target: Omit<Entry, 'id' | 'view' | 'theme'>, theme: Theme) {
    const view = new WebContentsView({ webPreferences: {
      nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true,
      ...(inbox.has(id)?{preload:join(__dirname,'preload.js'), additionalArguments:['--tool-inbox']}:{}),
      partition: 'assistant-local-' + id + '-' + target.info.installation,
      webviewTag: false, navigateOnDragDrop: false, spellcheck: false,
    } })
    const entry = { ...target, id, view, theme }
    const web = view.webContents
    const isolated = web.session
    const downloaded=(_event:Electron.Event,item:Electron.DownloadItem,source:Electron.WebContents)=>{
      if(source!==web||!['pdf-kit','image-studio'].includes(id))return
      item.once('done',(_e,state)=>{if(state==='completed')workPet('done')})
    }
    isolated.on('will-download',downloaded)
    web.once('destroyed',()=>isolated.removeListener('will-download',downloaded))
    isolated.setPermissionCheckHandler(() => false)
    isolated.setPermissionRequestHandler((_contents, _name, answer) => answer(false))
    isolated.setDisplayMediaRequestHandler((_request, answer) => answer(null))
    isolated.webRequest.onBeforeRequest((details, next) => {
      const value = details.url
      const local = value.startsWith(target.url) || value.startsWith('blob:' + target.url)
      next({ cancel: !(local || value.startsWith('data:') && details.resourceType === 'image') })
    })
    web.setWindowOpenHandler(({ url }) => {
      const link = externalLink(url)
      if (link && entry === current && !win.isDestroyed()) {
        void dialog.showMessageBox(win, {
          type: 'question', title: '打开外部链接', message: '用默认浏览器打开此链接？',
          detail: link, buttons: ['打开', '取消'], defaultId: 1, cancelId: 1,
        }).then(answer => {
          if (answer.response === 0 && current === entry) return shell.openExternal(link)
        }).catch(() => {})
      }
      return { action: 'deny' }
    })
    web.on('will-navigate', event => event.preventDefault())
    web.on('will-redirect', event => event.preventDefault())
    web.on('will-attach-webview', event => event.preventDefault())
    web.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown' || current !== entry || win.isDestroyed()) return
      if (input.alt && input.key === 'ArrowLeft') {
        event.preventDefault()
        win.webContents.send('system-tools-back')
      }
      if (input.control && ['r','R'].includes(input.key) || input.key === 'F5') event.preventDefault()
    })
    web.on('render-process-gone', () => {
      if (views.get(id) === entry) {
        close(id)
        notify('工具页面意外退出，请重新打开。')
      }
    })
    web.once('destroyed', () => {
      if (views.get(id) !== entry) return
      views.delete(id)
      if (current === entry) current = null
      notify()
    })
    view.setBackgroundColor(theme === 'dark' ? '#191b2d' : '#f5f7f6')
    return entry
  }
  async function open(win: BrowserWindow, id: string, separate: boolean, theme: Theme) {
    if (!separate && views.has(id)) {
      const existing = views.get(id)!
      try { await verifyTool(existing) } catch {
        // A local page can still export work after a server stops. Never discard it automatically.
        notify('服务已停止，页面中未导出的结果仍保留。保存后关闭页面并重新打开。')
      }
      return 'embedded'
    }
    const target = await prepareTool(win, id, separate)
    if (!target || quitting || win.isDestroyed() || win !== host) return 'cancelled'
    if (target.opened) return target.opened
    if (!target.url || !target.info) throw Error('无法打开此工具。')
    if ([...views.values()].some(entry => entry.source !== target.source))
      throw Error('请先关闭来自其他目录的页面。')
    const entry = create(id, win, { url: target.url, source: target.source, info: target.info }, theme)
    const web = entry.view.webContents
    let timer: ReturnType<typeof setTimeout> | undefined
    try {
      const targetUrl = target.url + '?assistant=' + theme
      await Promise.race([
        web.loadURL(targetUrl),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(Error('timeout')), 15000) }),
      ])
      if (web.isDestroyed() || web.getURL() !== targetUrl || win !== main() || win.isDestroyed())
        throw Error('not available')
      // A closed or replaced main window cannot hand off a pending page.
      if (host !== win || quitting) throw Error('closed')
      views.set(id, entry)
      notify()
      place()
      return 'embedded'
    } catch {
      if (!web.isDestroyed()) web.close({ waitForBeforeUnload: false })
      throw Error('工具页面没有载入，请检查端口后重试，或从工具箱打开。')
    } finally {
      clearTimeout(timer)
    }
  }
  ipcMain.on('system-tools-place', (event, next: Slot | null) => {
    if (!authorized(event)) return
    slot = next && approved(next.id) ? next : null
    place()
  })
  ipcMain.handle('system-tools', async (event, action: string, id: string, dark: boolean, key?:string) => {
    const win = authorized(event)
    if (!win) throw Error('请从桌面助手的系统工具操作。')
    if (action === 'status') return status()
    if (resetting) throw Error('正在切换目录。')
    if (action === 'forget' || action === 'choose') {
      if (pending.size) throw Error('请等工具启动后再切换目录。')
      if (views.size) throw Error('请先保存工作并关闭已打开的工具页面。')
      resetting = true
      try {
        if (action === 'choose') await connect(win, true)
        else await disconnect()
        return await status()
      } finally { resetting = false }
    }
    if (!approved(id) && !(action === 'separate' && id === 'toolbox')) throw Error('未知工具。')
    if (action === 'close') {
      if (!views.has(id)) return status()
      const decision = await dialog.showMessageBox(win, {
        type: 'question', title: '关闭工具页面', defaultId: 1, cancelId: 1,
        message: '关闭「' + catalog.find(t => t.id === id)?.title + '」页面？',
        detail: '未保存的内容会丢失。只需暂时离开可点「返回」。' +
          (id === 'lan-drop' ? '已开启的传输会继续到期，请先在页面内结束收发。' :
            id === 'github-radar' ? '拾星服务会继续运行，可在工具箱中停止。' : '空闲的本机服务会稍后自动退出。'),
        buttons: ['关闭页面', '保留'],
      })
      if (decision.response === 0) close(id)
      return status()
    }
    if (action !== 'open' && action !== 'separate') throw Error('不支持的操作。')
    const taskKey = action + ':' + id
    if (!pending.has(taskKey)) {
      pending.set(taskKey, open(win, id, action === 'separate', dark ? 'dark' : 'light')
        .finally(() => pending.delete(taskKey)))
    }
    const result = await pending.get(taskKey)
    if (key && action==='open') {
      if(result==='embedded') await deliver(id,key,win)
      else if(result!=='cancelled') throw Error('请在助手内打开工具后再传入文件。')
    }
    return { ...(await status()), result }
  })
  app.on('before-quit', () => { quitting = true; clear() })
}
