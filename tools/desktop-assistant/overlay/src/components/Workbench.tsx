import { useEffect, useRef, useState } from 'react'
import type { FileInfo } from '../../electron/workspace.mjs'
import { nativeNames } from '../../electron/tool-routing.mjs'
import { tools, NOTES_KEY, savedApps } from './tool-list'
import { Routes, reason } from './Workflow'
import type { CaptureRecord } from '../types'
import { Focus } from './Focus'
import { MediaLab } from './MediaLab'
import { ImageDesk } from './ImageDesk'
import { LongShot } from './LongShot'

const api = window.electronAPI
export function size(n: number) {
  return n < 1024 ? n + ' B' : n < 1048576 ? (n / 1024).toFixed(1) + ' KB' : (n / 1048576).toFixed(1) + ' MB'
}

export function Workbench({ id, token, back }: { id: string; token?: string; back: () => void }) {
  const [privateMode, protect] = useState<boolean>()
  const canceled = useRef(false)
  useEffect(() => {
    let fresh = true
    const change = (paused: boolean) => {
      fresh = false
      if (paused) canceled.current = true
      protect(paused)
    }
    const off = api.onWorkPrivacy(change)
    void api
      .workPrivacy()
      .then(value => {
        if (fresh) change(value)
      })
      .catch(() => {
        if (fresh) change(true)
      })
    return () => {
      fresh = false
      off()
    }
  }, [])
  useEffect(() => {
    document.querySelector('main')?.scrollTo(0, 0)
    const handle = (e: KeyboardEvent) => {
      if (e.altKey && e.key === 'ArrowLeft') {
        e.preventDefault()
        back()
      }
    }
    window.addEventListener('keydown', handle)
    return () => window.removeEventListener('keydown', handle)
  }, [back])
  const delivery = canceled.current ? undefined : token
  return (
    <section className="bench10" data-work={id}>
      <header>
        <button className="back10" onClick={back} title="Alt + ←">
          ← 返回
        </button>
        <h2>{nativeNames[id]}</h2>
        <span>桌面助手 · 本机工具</span>
      </header>
      {id === 'tomato' ? (
        <Focus />
      ) : privateMode === undefined ? null : id === 'omni-search' ? (
        <Search key={String(privateMode)} disabled={privateMode} />
      ) : privateMode ? (
        <p role="status" className="note10" data-paused>
          隐私暂停中，临时预览已关闭。恢复收集后可重新选择内容。
        </p>
      ) : id === 'file-shelf' ? (
        <Shelf />
      ) : id === 'long-shot' ? (
        <LongShot />
      ) : id === 'media-lab' ? (
        <MediaLab token={delivery} />
      ) : (
        <ImageDesk id={id} token={delivery} />
      )}
    </section>
  )
}

function Shelf() {
  const [rows, set] = useState<FileInfo[]>([]),
    [selected, choose] = useState<string[]>([])
  const [thumbnails, show] = useState<Record<string, string>>({})
  const [msg, say] = useState(''),
    [over, hover] = useState(false),
    [busy, disable] = useState(false)
  const ids = selected.length ? selected : rows.filter(row => !row.missing).map(row => row.id)
  const total = rows.filter(row => ids.includes(row.id)).reduce((sum, row) => sum + row.size, 0)
  const version = useRef(0)
  const previewKey = rows.flatMap(r => (r.previewId ? [r.previewId] : [])).join(',')
  useEffect(() => {
    let live = true
    show({})
    if (previewKey)
      void (async () => {
        const images = previewKey.split(',')
        for (let i = 0; i < images.length && live; i += 48) {
          const batch = await api.capturesThumbnails(images.slice(i, i + 48))
          if (live) show(prev => ({ ...prev, ...batch }))
        }
      })().catch(() => {})
    return () => {
      live = false
    }
  }, [previewKey])
  async function refresh(message = '') {
    const request = ++version.current
    if (message) say(message)
    try {
      const files = await api.shelf('list')
      if (request !== version.current) return
      set(files)
      choose(previous => previous.filter(id => files.some(r => r.id === id && !r.missing)))
    } catch (e) {
      say(reason(e))
    }
  }
  useEffect(() => {
    void refresh()
    const focus = () => void refresh()
    window.addEventListener('focus', focus)
    const off = api.onShelfChange(refresh)
    return () => {
      off()
      window.removeEventListener('focus', focus)
    }
  }, [])
  async function act(fn: () => Promise<string>) {
    if (busy) return
    disable(true)
    try {
      await refresh(await fn())
    } catch (e) {
      say(reason(e))
    } finally {
      disable(false)
    }
  }
  function drag(e: React.DragEvent, items: string[]) {
    e.preventDefault()
    if (items.length) api.shelfDrag(items)
  }
  return (
    <>
      <section
        className={'station10 drop10' + (over ? ' over' : '')}
        onDragOver={e => {
          e.preventDefault()
          hover(true)
        }}
        onDragLeave={e => {
          if (!e.currentTarget.contains(e.relatedTarget as Node)) hover(false)
        }}
        onDrop={e => {
          e.preventDefault()
          hover(false)
          const files = Array.from(e.dataTransfer.files)
          void act(() => api.fileDrop(files))
        }}
      >
        <svg width="52" height="44" fill="none" viewBox="0 0 52 44" aria-hidden="true">
          <path
            d="M5 14V8a3 3 0 0 1 3-3h12l6 6h18a3 3 0 0 1 3 3v19a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4Z"
            stroke="currentColor"
            fill="currentColor"
            fillOpacity=".12"
            strokeWidth="2"
          />
          <path
            d="M5 16h42M26 20v12m-5-5 5 5 5-5"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </svg>
        <div>
          <h3>拖文件到这里，或拖给桌宠</h3>
          <p>按住 Shift 拖给桌宠可连续收集，不打开窗口。最多 100 项，只保留到退出助手。</p>
        </div>
        <button className="go" disabled={busy} onClick={() => void act(() => api.shelf('pick'))}>
          ＋ 添加文件
        </button>
      </section>
      <div className="bar10">
        <strong>
          {selected.length ? '已选 ' + selected.length + ' / ' : ''}
          {rows.length} 项 · {size(total)}
        </strong>
        <button
          draggable={!!ids.length}
          className="go"
          disabled={!ids.length}
          onDragStart={e => drag(e, ids)}
          onClick={() => say('按住此按钮，拖到聊天框或文件夹。')}
        >
          拖出{selected.length ? '所选' : '全部'} · {ids.length} ↗
        </button>
        <button disabled={!ids.length || busy} onClick={() => void act(() => api.shelf('copy', ids))}>
          复制到…
        </button>
        {selected.length > 0 && (
          <>
            <button onClick={() => choose([])}>取消选择</button>
            <button disabled={busy} onClick={() => void act(() => api.shelf('remove', ids))}>
              移除所选
            </button>
          </>
        )}
        <button
          disabled={!rows.length || busy}
          onClick={() => {
            if (confirm('清空本次暂存？原件仍保留。')) void act(() => api.shelf('clear'))
          }}
        >
          清空
        </button>
      </div>
      <Routes ids={ids} source="shelf" warn={say} />
      {msg && (
        <div className="note10" role="status">
          {msg}
        </div>
      )}
      {!rows.length ? (
        <div className="empty10">从不同文件夹分批放入，最后一次拖走。移除条目不会删除原件。</div>
      ) : (
        <section className="station10 list10">
          {rows.map(row => (
            <div className="entry10" key={row.id}>
              <input
                type="checkbox"
                aria-label={'选择 ' + row.name}
                checked={selected.includes(row.id)}
                disabled={row.missing}
                onChange={e =>
                  choose(e.target.checked ? [...selected, row.id] : selected.filter(k => k !== row.id))
                }
              />
              {row.previewId && (
                <img
                  draggable={false}
                  className="preview10"
                  src={thumbnails[row.previewId] || undefined}
                  alt=""
                />
              )}
              <button
                draggable={!row.missing}
                className="file10"
                title={row.name}
                disabled={row.missing}
                onDragStart={e => drag(e, selected.includes(row.id) ? ids : [row.id])}
                onClick={() => void act(() => api.shelf('show', [row.id]))}
              >
                {row.label || row.name}
              </button>
              <small>{row.missing ? '已变动，请重加' : row.source + ' · ' + size(row.size)}</small>
              <button
                aria-label={'移除 ' + row.name}
                disabled={busy}
                onClick={() => void act(() => api.shelf('remove', [row.id]))}
              >
                移除
              </button>
            </div>
          ))}
          <small>点文件名定位原件。按勾选顺序发送到工具，每次最多 48 项。未勾选时处理全部有效文件。</small>
        </section>
      )}
    </>
  )
}

type Result = { category: string; title: string; sub?: string; action: () => Promise<unknown> | void }
function Search({ disabled }: { disabled: boolean }) {
  const [text, type] = useState(''),
    [pointer, move] = useState(0),
    [msg, say] = useState('')
  const [files, show] = useState<Awaited<ReturnType<typeof api.fileSearch>>>([]),
    [busy, wait] = useState(false)
  const [matches, set] = useState<CaptureRecord[]>([])
  const q = text.trim().toLowerCase()
  const input = useRef<HTMLInputElement>(null),
    query = useRef(q)
  query.current = q
  useEffect(() => {
    move(0)
    show([])
    set([])
    say('')
    if (!q || disabled) return
    let live = true
    const timer = setTimeout(async () => {
      try {
        const [state, ocr] = await Promise.all([
          api.capturesGet(),
          api.searchOCR(q).catch(() => [] as string[]),
        ])
        if (live)
          set(
            state.records
              .filter(
                r =>
                  !r.deletedAt &&
                  (ocr.includes(r.id) ||
                    [r.title, r.folder, ...(r.tags || [])].join(' ').toLowerCase().includes(q))
              )
              .slice(0, 18)
          )
      } catch {
        if (live) say('无法检索截图库。')
      }
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [q, disabled])
  const results: Result[] = []
  if (q) {
    for (const tool of tools
      .filter(t => [t.title, t.keywords, t.id].join(' ').toLowerCase().includes(q))
      .slice(0, 6))
      results.push({
        category: '工具',
        title: tool.title,
        sub: tool.hint,
        action: () => api.workOpen(tool.id),
      })
    for (const a of savedApps()
      .filter(a => [a.name, a.command].join(' ').toLowerCase().includes(q))
      .slice(0, 8))
      results.push({
        category: '应用',
        title: a.name,
        action: async () => {
          const r = await api.launchApp(a.command)
          say(r.success ? '已启动 ' + a.name : r.error || '启动失败')
        },
      })
    if (!disabled) {
      const notes = (localStorage.getItem(NOTES_KEY) || '')
        .split(/\r?\n/)
        .filter(line => line.toLowerCase().includes(q))
        .slice(0, 6)
      for (const line of notes)
        results.push({ category: '笔记', title: line.slice(0, 140), action: () => api.workOpen('notes') })
      for (const r of matches)
        results.push({
          category: '截图',
          title: r.title || '截图',
          sub: new Date(r.timestamp).toLocaleString(),
          action: () => api.searchCapture(r.id),
        })
    }
    for (const f of files)
      results.push({ category: '文件', title: f.name, sub: f.path, action: () => api.fileReveal(f.path) })
  }
  async function perform(fn: Result['action']) {
    try {
      await fn()
    } catch (e) {
      say(reason(e))
    }
  }
  async function findFiles() {
    wait(true)
    try {
      const rows = await api.fileSearch(q)
      if (q === query.current) {
        show(rows)
        say(rows.length ? '点击文件定位到原目录。' : '未找到文件或未选择目录。')
      }
    } catch (e) {
      say(reason(e))
    } finally {
      wait(false)
      input.current?.focus()
    }
  }
  return (
    <>
      <div className="station10">
        <div className="bar10">
          <input
            className="wide10"
            type="search"
            aria-label="万能搜索"
            autoFocus
            ref={input}
            placeholder="搜索工具、应用、笔记、截图标题、标签与已索引的文字"
            value={text}
            onChange={e => type(e.target.value)}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing) return
              if (e.key === 'Enter' && results[pointer]) void perform(results[pointer].action)
              if (['ArrowUp', 'ArrowDown'].includes(e.key) && results.length) {
                e.preventDefault()
                const next = (pointer + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length
                move(next)
                document.getElementById('hit10-' + next)?.scrollIntoView({ block: 'nearest' })
              }
            }}
          />
          <button disabled={!q || busy} onClick={() => void findFiles()}>
            {busy ? '正在查找…' : '选择目录查文件'}
          </button>
        </div>
        <p>↑ ↓ 选择 · Enter 打开 · Esc 清空。文件只在所选目录内搜索，最多 4 层、50 条。</p>
        {disabled && <small>隐私暂停中，已隐藏截图与笔记。</small>}
      </div>
      {msg && (
        <div className="note10" role="status">
          {msg}
        </div>
      )}
      <div className="hits10">
        {results.map((r, i) => (
          <button
            key={i}
            id={'hit10-' + i}
            aria-current={pointer === i}
            onClick={() => void perform(r.action)}
          >
            <span>{r.category}</span>
            <strong>{r.title}</strong>
            <small>{r.sub}</small>
          </button>
        ))}
      </div>
      {!results.length && (
        <div className="empty10">
          {q ? '没有匹配结果。也可以选择文件夹查找同名文件。' : '从一个关键词开始。'}
        </div>
      )}
    </>
  )
}
