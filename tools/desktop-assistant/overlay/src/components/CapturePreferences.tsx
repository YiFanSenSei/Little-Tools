import {useEffect, useRef, useState} from 'react'
import type { CaptureState } from '../types'

export const pauseLabel = (until?:number) => until === -1 ? '全部收集已暂停' : until ?
  '隐私暂停至 '+new Date(until).toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit'}) : ''

export function CapturePreferences({state,close,apply}:{
  state:CaptureState;close:()=>void;apply:(value:CaptureState)=>void
}){
  const dialog=useRef<HTMLDialogElement>(null)
  const [quota,setQuota]=useState(String(state.settings.quotaMB || 2048))
  const [days,setDays]=useState(String(state.settings.retentionDays || 0))
  const [quick,setQuick]=useState(!!state.settings.quickKey)
  const [usage,setUsage]=useState<Awaited<ReturnType<typeof window.electronAPI.capturesUsage>>|null>(null)
  const [error,setError]=useState('')
  const [saving,setSaving]=useState(false)
  const [compatibility,setCompatibility]=useState('')
  async function legacyCopy(){
    setSaving(true)
    setError('')
    setCompatibility('正在生成旧版副本…')
    try{
      const result=await window.electronAPI.capturesExportLegacy()
      setCompatibility(result?'已导出 '+result.count+' 张。请在所选目录查看新建的 DesktopCapture-0.6 文件夹。':'')
    }catch(e){
      setCompatibility('')
      setError(String(e).replace(/^Error: Error invoking remote method '[^']+': (?:Error: )?/,''))
    }finally{setSaving(false)}
  }
  const mb=(n:number)=>(n/1024**2).toFixed(1)+' MB'
  const over=Number(quota)*1024**2<state.bytes
  useEffect(()=>{
    const element=dialog.current!
    element.showModal()
    let live=true
    void window.electronAPI.capturesUsage().then(value=>{if(live)setUsage(value)}).catch(()=>{if(live)setError('无法统计占用。')})
    return ()=>{live=false;element.close()}
  },[])
  async function save(){
    setSaving(true)
    try{
      const next=await window.electronAPI.capturesConfigure({quotaMB:Number(quota),retentionDays:Number(days),quickKey:quick})
      apply(next)
      close()
    }catch(e){setError(String(e).replace(/^Error: Error invoking remote method '[^']+': (?:Error: )?/,''));setSaving(false)}
  }
  return <dialog ref={dialog} className="capture-prefs" aria-label="图库设置" onCancel={e=>{e.preventDefault();if(!saving)close()}}>
    <form onSubmit={event=>{event.preventDefault();void save()}}>
      <h2>图库设置</h2>
      <p>原图占用 {mb(state.bytes)}，其中回收站 {mb(state.trashBytes||0)}。{usage?'缩略图和索引 '+mb(usage.thumbnails+usage.indexes)+'，文件合计 '+mb(usage.total)+'。':'正在统计占用…'}</p>
      <progress max={state.maxBytes} value={Math.min(state.bytes,state.maxBytes)}/>
      <label>原图容量上限（MB）<input type="number" required min="128" max="102400" step="1" value={quota} onChange={e=>setQuota(e.target.value)}/></label>
      <p>默认 2048 MB。达到上限会暂停收集，不会删除原图。</p>
      {over&&<p className="capture-error">上限不能低于已有原图的占用。</p>}
      <label>保留天数<input type="number" required min="0" max="3650" step="1" value={days} onChange={e=>setDays(e.target.value)}/></label>
      <p>0 表示永久保留。启用后立即检查，以后每小时检查一次。过期的非收藏截图移入回收站，恢复后重新计时。清空回收站才会释放空间。</p>
      <label>快速打开最近截图<input type="checkbox" checked={quick} onChange={e=>setQuick(e.target.checked)}/></label>
      <p><kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>空格</kbd>，默认关闭。不会替换系统截图快捷键。</p>
      <details>
        <summary>兼容旧版本</summary>
        <p>在所选位置新建 0.6 版可用的本机明文副本，包含非回收站原图、名称和收藏。副本关闭图片与文字收集，不影响当前图库。请选择私人目录。</p>
        <button type="button" disabled={saving} onClick={legacyCopy}>导出旧版图库副本</button>
        <p role="status">{compatibility}</p>
      </details>
      {error&&<p role="alert" className="capture-error">{error}</p>}
      <div className="prefs-actions">
        <button type="button" disabled={saving} onClick={close}>取消</button>
        <button type="submit" className="capture-primary" disabled={saving||over}>{Number(days)>0?'保存并检查过期截图':'保存设置'}</button>
      </div>
    </form>
  </dialog>
}
