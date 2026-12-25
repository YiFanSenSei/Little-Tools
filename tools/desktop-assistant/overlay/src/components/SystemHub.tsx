import { useLayoutEffect, useEffect, useRef, useState } from 'react'
import { catalog, type Item, type ToolStatus } from '../../electron/tool-policy.mjs'
import './SystemHub.css'

type Builtin = 'launcher' | 'clipboard' | 'file-search' | 'notes'
const local: (Item & { id: Builtin })[] = [
  { id: 'launcher', title: '应用启动器', hint: '自定义常用应用', icon: 'apps', tone: 'violet', keywords: '快速启动 程序 计算器' },
  { id: 'clipboard', title: '剪贴板管理', hint: '查找复制过的文字', icon: 'clipboard', tone: 'mint', keywords: '历史 粘贴' },
  { id: 'file-search', title: '文件搜索', hint: '按名称查找文件', icon: 'search', tone: 'blue', keywords: '查询' },
  { id: 'notes', title: '快速笔记', hint: '记录想法，自动保存', icon: 'notes', tone: 'gold', keywords: '记事 文字 草稿' },
]
const line: Record<string,string> = {
  folder: 'M3 8v-2a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v1M3 9h17.5a1 1 0 0 1 1 1.2L20 18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2L2 10a1 1 0 0 1 1-1ZM8 14h7m-7 3h4',
  image: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 17l6-6 6 6 3-3 3 3M17 8a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  pdf: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6M7 17c4-2 5-8 4-8-2 0 1 8 5 7 2-2-8-2-9 1Z',
  share: 'M2 5a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v2M2 5v10a2 2 0 0 0 2 2h6m-4 3h4m-2-3v3M5 10h6m-2-2 2 2-2 2M15 9h5a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2Zm2 9h1',
  ideas: 'M9 18h6m-5 3h4M9 15c0-1.7-4-3.1-4-7a7 7 0 0 1 14 0c0 3.9-4 5.4-4 7H9Zm3-.1V10m-2-2 2 2 2-2',
  bolt: 'M14 2 4 14h7l-1 8 10-13h-7l1-7Z',
  monitor: 'M2 13h5l3-6 4 10 3-6h5M4 9V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v2M4 16v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  star: 'm12 2 2.9 6.3L22 9.2l-5.2 4.9L18 21l-6-3.4L6 21l1.2-6.9L2 9.2l7.1-.9L12 2Z',
  apps: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  clipboard: 'M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2M9 3h6a1 1 0 0 1 1 1v2a1 1 0 0 1-1 1H9a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM8 12h8m-8 4h6',
  search: 'M18 10.5A7.5 7.5 0 1 1 3 10.5a7.5 7.5 0 0 1 15 0Zm-2 5.5 5.5 5.5',
  notes: 'M12 4H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-6M17 4l3 3M8 16l1-4L19 2l3 3-10 10-4 1Z',
  settings: 'M3 7h8m6 0h4M3 17h4m6 0h8M17 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0Zm-4 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
  pop: 'M14 3h7v7m0-7L10 14M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5',
  close: 'M5 5l14 14M5 19 19 5',
  back: 'M20 12H4m7-7-7 7 7 7',
}
function Icon({ name }: { name: string }) {
  return <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={line[name]} /></svg>
}
const api = window.electronAPI
const dark = () => document.documentElement.dataset.theme !== 'light'
const failure = (error: unknown) => String(error).split('Error: ').pop() || '打开失败，请重试。'
const connection = {
  linked: '已连接本机合集',
  found: '已找到本机合集，首次打开时确认目录',
  missing: '请选择包含 tools.json 的 Little-Tools 目录',
  broken: '上次的目录不可用，请重新选择',
}

export function SystemHub({ onBuiltin, toolId, onHandled }: {
  onBuiltin: (view: Builtin) => void
  toolId?: string
  onHandled: () => void
}) {
  const [active, setActive] = useState<Item | null>(null)
  const [info, setInfo] = useState<ToolStatus | null>(null)
  const [notice, say] = useState('')
  const [busy, setBusy] = useState('')
  const [settings, configure] = useState(false)
  const [search, query] = useState('')
  const slot = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const live = useRef(true)
  const launched = useRef(false)
  const requestInFlight = useRef(false)
  function back() { setActive(null); say('') }
  function update(value: ToolStatus) {
    if (!live.current) return
    setInfo(value)
    setActive(item => item && !value.open.includes(item.id) ? null : item)
  }
  useEffect(() => {
    live.current = true
    const refresh = (message = '') => {
      if (message) say(message)
      void api.systemTools('status').then(update).catch(e => say(failure(e)))
    }
    const unsubscribe = api.onSystemTools(refresh)
    const leave = api.onToolBack(back)
    refresh()
    return () => { live.current = false; unsubscribe(); leave() }
  }, [])
  useEffect(() => {
    if (toolId && !launched.current && info && !busy) {
      launched.current = true
      onHandled()
      void request('open', toolId)
    }
  }, [toolId, info, busy])
  useLayoutEffect(() => {
    if (!active || !slot.current) return
    const element = slot.current
    // The hub can be scrolled when the window is small. Measure at the new origin.
    const main = element.closest('main')
    if (main) main.scrollTop = 0
    const place = () => {
      const { x, y, width, height } = element.getBoundingClientRect()
      api.placeTool({id: active.id, dark: dark(), box: {x, y, width, height}})
    }
    const observer = new ResizeObserver(place)
    observer.observe(element)
    window.addEventListener('resize', place)
    place()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      api.placeTool(null)
    }
  }, [active, notice])
  async function request(action: 'choose' | 'forget' | 'open' | 'close' | 'separate', id = '') {
    if (requestInFlight.current) return
    requestInFlight.current = true
    say('')
    setBusy(id || action)
    try {
      const result = await api.systemTools(action, id, dark())
      if (!live.current) return
      update(result)
      if (result.result === 'embedded') {
        if (result.open.includes(id)) setActive(catalog.find(item => item.id === id) || null)
        configure(false)
      } else if (result.result === 'browser') say('已用浏览器打开。全局热键和置顶需要独立窗口。')
      else if (result.result === 'native') say('已打开独立窗口。当前页面的临时内容会留在这里。')
      else if (result.result === 'manager') say('已请求打开工具箱。')
      else if (action === 'choose' && result.source === 'linked') configure(false)
    } catch (error) { say(failure(error)) }
    finally { requestInFlight.current = false; if (live.current) setBusy('') }
  }
  if (active) {
    return <section className="hub9-view" aria-label={active.title}>
      <div className="hub9-bar">
        <button className="hub9-btn" onClick={back} title="保留页面并返回工具列表（Alt + ←）"><Icon name="back"/>返回</button>
        <h2>{active.title}</h2>
        <button className="hub9-btn hub9-pop" disabled={!!busy}
          title="另开独立窗口，保留当前页面的工作" onClick={() => void request('separate', active.id)}>
          <Icon name="pop"/><span>{active.id === 'quick-launch' ? '独立热键窗口' : active.id === 'system-widget' ? '桌面置顶窗口' : '独立打开'}</span>
        </button>
        <button className="hub9-btn" aria-label="关闭页面" title="关闭此页面" disabled={!!busy}
          onClick={() => void request('close', active.id)}><Icon name="close"/></button>
      </div>
      {notice && <div role="status" className="hub9-notice">{notice}<button onClick={() => say('')}>知道了</button></div>}
      <div ref={slot} className="hub9-slot" />
    </section>
  }
  const terms = search.trim().toLowerCase().split(/\s+/)
  const matched = (item: Item) => terms.every(word =>
    (item.title + ' ' + item.hint + ' ' + item.keywords + ' ' + item.id).toLowerCase().includes(word))
  const builtins = local.filter(matched)
  const other = catalog.filter(matched)
  function card(item: Item, select: () => void, builtin = false) {
    const open = info?.open.includes(item.id)
    return <button key={item.id} className={'hub9-card hub9-' + item.tone}
      disabled={!builtin && !!busy} onClick={select} data-tool={item.id} title={item.hint}
      aria-busy={busy === item.id}>
      <span className="hub9-symbol"><Icon name={item.icon}/></span>
      <span className="hub9-title">{item.title}</span>
      <span className="hub9-hint">{busy === item.id ? '正在打开…' : item.hint}</span>
      {open && <span className="hub9-dot" title="页面已保留"><span className="hub9-sr">已打开</span></span>}
    </button>
  }
  const openPage = (id: string) => void request('open', id)
  const message = busy ? (busy === 'choose' ? '请选择合集目录…' : '正在准备本机工具…') : notice
  return <section className="hub9" aria-label="系统工具">
    <header className="hub9-head">
      <h2>系统工具</h2>
      <label className="hub9-search">
        <Icon name="search"/>
        <input type="search" placeholder="搜索工具或用途" aria-label="搜索工具或用途"
          value={search} ref={input} onChange={e => query(e.target.value)}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') query('')
            if (e.key === 'Enter' && !e.repeat && search.trim()) {
              if (other[0]) openPage(other[0].id)
              else if (builtins[0]) onBuiltin(builtins[0].id)
            }
          }}/>
      </label>
      <button onClick={() => configure(v => !v)} className="hub9-btn" aria-expanded={settings}
        title="管理工具目录与连接" aria-label="管理工具"><Icon name="settings"/><span>管理</span></button>
    </header>
    {settings && <div className="hub9-settings">
      <strong>{info ? connection[info.source] : '检查本机目录…'}</strong>
      <div className="hub9-controls">
        <button className="hub9-btn" disabled={!!busy} onClick={() => void request('choose')}>选择目录</button>
        {(info?.source === 'linked' || info?.source === 'broken') &&
          <button className="hub9-btn" disabled={!!busy} onClick={() => void request('forget')}>断开连接</button>}
        <button className="hub9-btn" disabled={!!busy}
          onClick={() => void request('separate','toolbox')}>打开工具箱<Icon name="pop"/></button>
      </div>
      <small>仅连接可信目录。工具按需启动，桌宠周报在宠物设置中单独开启。</small>
    </div>}
    {message && <div className="hub9-notice" role="status">{message}
      {!busy && <button onClick={() => configure(true)}>管理连接</button>}
    </div>}
    {other.length > 0 && <>
      <div className="hub9-sub">
        <h3>小工具</h3>
        {info && info.source !== 'linked' ?
          <button className="hub9-connect" onClick={() => void request('choose')} disabled={!!busy}>
            {info.source === 'found' ? '已找到本机合集' : '选择合集目录'}</button>
          : info && <span className="hub9-connected">本机已连接</span>}
      </div>
      <div className="hub9-grid">{other.map(item => card(item, () => openPage(item.id)))}</div>
    </>}
    {builtins.length > 0 && <>
      <div className="hub9-sub"><h3>助手内置</h3></div>
      <div className="hub9-grid">{builtins.map(item => card(item, () => onBuiltin(item.id), true))}</div>
    </>}
    {!other.length && !builtins.length && <div className="hub9-empty">没有匹配的工具
      <button className="hub9-btn" onClick={() => { query(''); input.current?.focus() }}>清空搜索</button>
    </div>}
    {!!info?.open.length && <div className="hub9-session">
      <h3>保留的页面</h3>
      {info.open.map(id => <div key={id}>
        <button onClick={() => openPage(id)} disabled={!!busy}>{catalog.find(tool => tool.id === id)?.title}</button>
        <button aria-label={'关闭 ' + (catalog.find(tool => tool.id === id)?.title || '')}
          onClick={() => void request('close', id)} disabled={!!busy}><Icon name="close"/></button>
      </div>)}
    </div>}
  </section>
}
