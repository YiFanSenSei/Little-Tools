import {readClipboardImage,writeClipboardImage} from './clipboard-images'
import {app,globalShortcut,BrowserWindow,dialog,ipcMain,nativeImage,shell} from 'electron'
import {join} from 'node:path'
import { registerCaptureTools } from './capture-tools'
import {CaptureStore, validateSettings, privacyPaused, type CaptureState} from './capture-store.mjs'
import {createCollector} from './capture-collector.mjs'
import {createClipboardRevision} from './clipboard-revision.mjs'
import {EventEmitter} from 'node:events'
type CaptureEvent={kind:'captured';id:string}|{kind:'changed'}|{kind:'problem';message:string}
const events=new EventEmitter()
let snipping:()=>Promise<boolean>=async()=>{if(process.platform!=='win32')throw new Error('请使用当前系统截图快捷键');await shell.openExternal('ms-screenclip:');return true}
export function setSnippingHandler(handler:()=>Promise<boolean>){snipping=handler}
export function onCaptureEvent(listener:(event:CaptureEvent)=>void){events.on('activity',listener);return ()=>{events.off('activity',listener)}}

type Settings = CaptureState['settings']
const recentKey = 'CommandOrControl+Shift+Space'
let showRecent: (()=>void) | undefined
let store:CaptureStore
let collector:ReturnType<typeof createCollector>
const revision=createClipboardRevision()
let lastFallback=0
let suspended=false
let textResumed=()=>{}
let message='',monitor:ReturnType<typeof setInterval>|null=null
let maintenance:ReturnType<typeof setInterval>|null=null
let resuming=false, configuring=Promise.resolve()
function notify(){for(const win of BrowserWindow.getAllWindows())if(!win.isDestroyed())win.webContents.send('captures-changed');events.emit('activity',{kind:'changed'})}
function errorText(e:unknown){return e instanceof Error?e.message:'操作失败，请检查本机磁盘空间和权限。'}
function problem(e:unknown){message=typeof e==='string'?e:errorText(e);events.emit('activity',{kind:'problem',message});notify()}
function saved(id:string){message='新截图已收纳';events.emit('activity',{kind:'captured',id})}
export function capturesState(){return {...store.state(),message}}
export function capturesSummary(since:number){return {enabled:store.enabled,paused:privacyPaused(store.settings),unread:store.records.reduce((n,r)=>n+Number(!r.deletedAt&&r.timestamp>since),0)}}
export function suspendCaptureWork(value:boolean){suspended=value;collector?.setSuspended(value);if(!value)pollCapture()}
export function captureWorkSuspended(){return suspended}
export function clipboardRevision(){return revision.read()}
export function onTextResumed(handler:()=>void){textResumed=handler}
export async function prepareSnipping(){await collector.armOnce();return ()=>collector.cancelOnce()}
export function registerRecentKey(handler:()=>void){
  showRecent=handler
  if(store.settings.quickKey && !globalShortcut.register(recentKey,handler)) problem('最近截图快捷键被占用，请释放 Ctrl + Shift + 空格 后重新开启。')
}

function previewFromOriginal(data:Buffer) {
  const image = nativeImage.createFromBuffer(data)
  if (image.isEmpty()) return ''
  const {width,height} = image.getSize()
  const scale = Math.min(320 / width, 200 / height, 1)
  return image.resize({width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale))}).toDataURL()
}

async function expire() {
  const count = await store.expire()
  if(count){message='已将 '+count+' 张过期截图移入回收站，可随时恢复。'; notify()}
}

function configure(patch:Partial<Settings>, expiry?:number) {
  const pending = configuring.then(async () => {
    const safe = validateSettings(patch)
    const previous = store.settings
    if (expiry && previous.pausedUntil !== expiry) return
    const next = {...previous,...safe}
    const resumed = privacyPaused(previous) && !privacyPaused(next)
    if (privacyPaused(previous) && !resumed && (safe.enabled || safe.textEnabled)) {
      throw new Error('隐私暂停仍在生效，请先在截图收纳中恢复。')
    }
    const keyChanged = safe.quickKey !== undefined && !!previous.quickKey !== safe.quickKey
    if (keyChanged && safe.quickKey && (!showRecent || globalShortcut.isRegistered(recentKey) || !globalShortcut.register(recentKey,showRecent))) {
      throw new Error('快捷键已被占用，未启用 Ctrl + Shift + 空格。')
    }
    try {
      if (safe.enabled !== undefined || safe.pausedUntil !== undefined) collector.cancelOnce()
      if ((resumed || !previous.enabled) && !next.pausedUntil && next.enabled) await collector.baseline()
      await store.configure(safe)
    } catch(error) {
      if (keyChanged && safe.quickKey) globalShortcut.unregister(recentKey)
      if (store.warning) { textResumed(); notify() }
      throw error
    }
    if (keyChanged && !safe.quickKey) globalShortcut.unregister(recentKey)
    if (resumed || previous.textEnabled !== next.textEnabled || privacyPaused(next)) textResumed()
    message = ''
    notify()
    if(safe.retentionDays || resumed) await expire()
  })
  configuring = pending.catch(()=>{})
  return pending.then(()=>capturesState())
}

export function setCaptureEnabled(enabled:boolean){return configure({enabled})}

export function pollCapture(){
  const until = store.settings.pausedUntil
  if (until && until>0 && Date.now()>=until && !resuming) {
    resuming=true
    void configure({pausedUntil:0},until).catch(problem).finally(()=>{resuming=false})
    return
  }
  if(revision.read()===null){if(Date.now()-lastFallback<1200)return;lastFallback=Date.now()}
  void collector.poll()
}

export async function startCaptures(){
  store=new CaptureStore(join(app.getPath('userData'),'captures'));await store.load()
  await revision.start()
  collector=createCollector({
    store,readImage:readClipboardImage,readRevision:()=>revision.read(),onChange:notify,
    onError:problem,onSaved:record=>saved(record.id),
    confirmOnce:async()=>{
      const answer=await dialog.showMessageBox({type:'question',title:'仅收纳这一张？',
        message:'收集已暂停。刚检测到一张新图片，确认它是你主动截取的图片后再保存。',
        buttons:['取消','仅保存这一张'],defaultId:0,cancelId:0})
      return answer.response===1
    }
  })
  if (store.enabled) {
    try { await collector.baseline() } catch { message = '剪贴板暂时被占用，稍后会重试。' }
  }
  monitor=setInterval(pollCapture,350)
  maintenance=setInterval(()=>void expire().catch(problem),60*60*1000)
  void expire().catch(problem)
  registerCaptureTools(store,id=>{saved(id);notify()},problem)
  ipcMain.handle('captures-get',()=>capturesState())
  ipcMain.handle('captures-recent',async()=>{
    const {records,total}=store.recent()
    const thumbs=await store.thumbnails(records.map(record=>record.id), previewFromOriginal)
    return {total,records:records.map(record=>({...record,thumbnail:thumbs[record.id]}))}
  })
  ipcMain.handle('captures-thumbnails',(_e,ids:string[])=>store.thumbnails(ids,previewFromOriginal))
  ipcMain.handle('captures-usage',()=>store.usage())
  ipcMain.handle('captures-duplicates',()=>store.duplicates())
  ipcMain.handle('captures-import',async()=>{
    await collector.importCurrent();message='当前图片已导入';return capturesState()
  })
  ipcMain.handle('captures-configure',(_e,patch:Partial<Settings>)=>configure(patch))
  ipcMain.handle('captures-update',async(_e,ids:string[],patch:{title?:string;favorite?:boolean;deletedAt?:number|null})=>{
    const safe:{title?:string;favorite?:boolean;deletedAt?:number|null}={}
    if(typeof patch.title==='string')safe.title=patch.title.trim().slice(0,100)||'未命名截图'
    if(typeof patch.favorite==='boolean')safe.favorite=patch.favorite
    if(patch.deletedAt===null)safe.deletedAt=null
    else if(typeof patch.deletedAt==='number')safe.deletedAt=Date.now()
    await store.update(ids,safe);notify();return capturesState()
  })
  ipcMain.handle('captures-image',async(_e,id:string)=>'data:image/png;base64,'+(await store.image(id)).toString('base64'))
  ipcMain.handle('captures-copy',async(_e,id:string)=>{
    const data=await store.image(id),image=nativeImage.createFromBuffer(data)
    if(image.isEmpty())throw new Error('原图无法读取')
    collector.ownCopy(image);await writeClipboardImage(image);return true
  })
  ipcMain.handle('captures-export',async(_e,ids:string[])=>{
    if(!Array.isArray(ids)||ids.length>10000)throw new Error('无效选择')
    const result=await dialog.showOpenDialog({title:'选择导出位置（自动新建截图文件夹）',properties:['openDirectory','createDirectory']})
    if(result.canceled)return null
    return store.export(ids,result.filePaths[0])
  })
  ipcMain.handle('captures-export-legacy',async()=>{
    const result=await dialog.showOpenDialog({title:'选择本机位置，新建 0.6 版截图库副本',properties:['openDirectory','createDirectory']})
    if(result.canceled||!result.filePaths.length)return null
    return store.exportLegacy(result.filePaths[0],previewFromOriginal)
  })
  ipcMain.handle('captures-folder',()=>shell.openPath(store.root))
  ipcMain.handle('captures-empty-trash',async()=>{
    const choice=await dialog.showMessageBox({type:'warning',title:'永久清空截图回收站',message:'将永久删除回收站中的原图，无法撤销。',buttons:['取消','永久删除'],defaultId:0,cancelId:0})
    if (choice.response === 1) {
      try { await store.emptyTrash() } finally { notify() }
    }
    return capturesState()
  })
  ipcMain.handle('captures-snipping',()=>snipping())
  ipcMain.handle('captures-topmost',(_e,enabled:boolean)=>{const win=BrowserWindow.getFocusedWindow();win?.setAlwaysOnTop(enabled===true);return win?.isAlwaysOnTop()||false})
}
export function textHistoryEnabled(){return store?.settings.textEnabled===true&&!privacyPaused(store.settings)}
export function stopCaptures(){if(monitor)clearInterval(monitor);if(maintenance)clearInterval(maintenance);revision.stop()}
