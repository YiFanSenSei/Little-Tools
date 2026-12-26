import { useEffect, useState } from 'react'
import { Classify, Groups, Routes } from './Workflow'
import type { BasketState, CaptureRecord, IndexProgress } from '../types'

const api = window.electronAPI
const errorText = (e: unknown) => String(e).split('Error: ').pop() || '请重试'
const initial: BasketState = { ids: [], active: false, working: false, cursor: 0, message: '' }

function useBasket() {
  const [value, set] = useState(initial)
  useEffect(() => {
    if (!api.basket) return
    let mounted = true
    const refresh = () => {
      void api.basket('get').then(v => {
        if (mounted) set(v)
      })
    }
    refresh()
    const unsubscribe = api.onLibraryTools(refresh)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])
  return value
}

export function Basket({
  selected = [],
  recent,
  small = false,
  paused = false,
  onUseOrder,
}: {
  selected?: string[]
  recent?: CaptureRecord[]
  small?: boolean
  paused?: boolean
  onUseOrder?: (active: boolean) => void
}) {
  const { ids, message, active, working } = useBasket()
  const [open, show] = useState(false),
    [thumbnails, load] = useState<Record<string, string>>({})
  const [error, warn] = useState(''),
    [dragging, drag] = useState('')
  const key = ids.join(',')
  const useOrder = open && ids.length > 0
  useEffect(() => {
    onUseOrder?.(useOrder)
    return () => onUseOrder?.(false)
  }, [onUseOrder, useOrder])
  useEffect(() => {
    if (!open || !ids.length) return
    let live = true
    void api
      .capturesThumbnails(ids)
      .then(thumbs => {
        if (live) load(thumbs)
      })
      .catch(e => warn(errorText(e)))
    return () => {
      live = false
    }
  }, [open, key])
  if (!api.basket) return null
  async function run(action: Parameters<typeof api.basket>[0], items?: string[]) {
    warn('')
    try {
      const updated = await api.basket(action, items)
      show(updated.ids.length > 0)
      if (action === 'compose' && small) api.petPanelClose()
    } catch (e) {
      warn(errorText(e))
    }
  }
  function add(items: string[]) {
    void run('set', [...new Set([...ids, ...items])])
  }
  function reorder(id: string, index: number) {
    if (!ids.includes(id) || index < 0 || index >= ids.length) return
    const next = ids.filter(item => item !== id)
    next.splice(index, 0, id)
    void run('set', next)
  }
  return (
    <div className={'tray8' + (small ? ' compact' : '')}>
      <div className="tray8-bar">
        <button aria-expanded={open} onClick={() => show(!open)}>
          选图篮 · {ids.length} {open ? '▴' : '▾'}
        </button>
        {selected.length > 0 && (
          <button disabled={working} onClick={() => add(selected.slice().reverse())}>
            ＋ 加入所选
          </button>
        )}
        {small && (
          <button onClick={() => void run('latest')} disabled={working || !recent?.length}>
            选最近一组
          </button>
        )}
        {!open && ids.length > 0 && <button onClick={() => void run('next')}>复制下一张</button>}
      </div>
      {open && (
        <>
          {!small && !paused && <Groups ids={ids} warn={warn} load={items => void run('set', items)} />}
          {small && recent?.length ? (
            <div className="tray8-picker">
              {recent.map((record, index) => (
                <button
                  key={record.id}
                  aria-label={'选择最近第 ' + (index + 1) + ' 张'}
                  aria-pressed={ids.includes(record.id)}
                  onClick={() =>
                    ids.includes(record.id)
                      ? void run(
                          'set',
                          ids.filter(id => id !== record.id)
                        )
                      : add([record.id])
                  }
                >
                  <img alt="" src={record.thumbnail} />
                  <span>{ids.includes(record.id) ? '✓' : '＋'}</span>
                </button>
              ))}
            </div>
          ) : null}
          {!ids.length && (
            <p>
              {small
                ? '点缩略图选图，或直接选最近一组。'
                : '勾选任意截图加入篮子，跨分类保留。退出助手后清空。'}
            </p>
          )}
          {!!ids.length && (
            <>
              <div className="tray8-order">
                {ids.map((id, i) => (
                  <div
                    key={id}
                    draggable
                    onDragStart={e => {
                      drag(id)
                      e.dataTransfer.setData('text/plain', String(i))
                      e.dataTransfer.effectAllowed = 'move'
                    }}
                    onDragEnd={() => drag('')}
                    onDragOver={e => e.preventDefault()}
                    onDrop={e => {
                      e.preventDefault()
                      reorder(dragging, i)
                      drag('')
                    }}
                  >
                    <img draggable={false} alt={'选图 ' + (i + 1)} src={thumbnails[id] || undefined} />
                    <strong>{i + 1}</strong>
                    <button aria-label="前移" disabled={i === 0} onClick={() => reorder(id, i - 1)}>
                      ‹
                    </button>
                    <button
                      aria-label="后移"
                      disabled={i === ids.length - 1}
                      onClick={() => reorder(id, i + 1)}
                    >
                      ›
                    </button>
                    <button
                      aria-label="移出选图篮"
                      onClick={() =>
                        void run(
                          'set',
                          ids.filter(item => item !== id)
                        )
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div className="tray8-bar">
                <button
                  className="tray8-send"
                  draggable
                  onDragStart={e => {
                    e.preventDefault()
                    api.capturesDrag(ids)
                  }}
                  onClick={() => warn('按住「整组拖出」拖到聊天框即可。')}
                >
                  整组拖出 ↗
                </button>
                <button onClick={() => void run('compose')} disabled={ids.length < 2 || ids.length > 24}>
                  拼接
                </button>
                <button onClick={() => void run('start')} disabled={working || active}>
                  连续复制
                </button>
                <button onClick={() => void run('next')} disabled={working}>
                  下一张
                </button>
                {active && <button onClick={() => void run('stop')}>结束</button>}
                <button onClick={() => void run('set', [])}>清空篮子</button>
              </div>
              {!small && !paused && <Routes ids={ids} warn={warn} />}
              <p>{message || '拖动排序。清空篮子不会删除原图。'}</p>
            </>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </div>
  )
}

type Props = {
  all: CaptureRecord[]
  selected: string[]
  folder: string
  choose: (name: string) => void
  feedback: (s: string) => void
  revision: () => void
  paused: boolean
}
export function Organize({ all, selected, folder, choose, feedback, revision, paused }: Props) {
  const [open, setOpen] = useState(false)
  const [target, setTarget] = useState(''),
    [tags, setTags] = useState('')
  const [index, setIndex] = useState<IndexProgress>()
  const [busy, setBusy] = useState(false)
  const options = [
    ...new Set(
      all
        .filter(r => !r.deletedAt)
        .map(r => r.folder || '')
        .filter(Boolean)
    ),
  ].sort()
  useEffect(() => {
    if (!api.textIndex) return
    let live = true
    const refresh = () => {
      void api.textIndex('status').then(v => {
        if (live) {
          setIndex(v)
          if (!v.running) revision()
        }
      })
    }
    const off = api.onLibraryTools(refresh)
    refresh()
    return () => {
      live = false
      off()
    }
  }, [])
  async function change(action: () => Promise<unknown>) {
    setBusy(true)
    try {
      await action()
    } catch (e) {
      feedback(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  function organize() {
    void change(async () => {
      const patch: { folder?: string; tags?: string[] } = {}
      if (target) patch.folder = target === '/' ? '' : target
      if (tags) patch.tags = tags === '/' ? [] : tags.split(/[,，、\s]+/).filter(Boolean)
      if (!Object.keys(patch).length) return feedback('请填写分类或标签。')
      await api.capturesUpdate(selected, patch)
      setTarget('')
      setTags('')
      feedback('已整理 ' + selected.length + ' 张截图。')
    })
  }
  function build(ids: string[]) {
    if (
      !confirm(
        '将对 ' +
          ids.length +
          ' 张截图进行本机识字，并在本机保留可搜索的文字。不会上传或纳入工具箱备份。继续吗？'
      )
    )
      return
    void change(() => api.textIndex('build', ids))
  }
  return (
    <div className="organize8">
      <div className="tray8-bar">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>
          分类与识字 {open ? '▴' : '▾'}
        </button>
        {options.length > 0 && (
          <select value={folder} aria-label="按文件夹筛选" onChange={e => choose(e.target.value)}>
            <option value="">全部分类</option>
            <option value="/">未分类</option>
            {options.map(s => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        {!!index?.running && (
          <span>
            识别进度 {index.done}/{index.total}
          </span>
        )}
      </div>
      {open && (
        <div className="organize-box">
          <Classify all={all} selected={selected} paused={paused || !!index?.running} feedback={feedback} />
          <div className="tray8-bar">
            <input
              maxLength={32}
              list="folder-labels"
              placeholder="分类名，如工作"
              value={target}
              onChange={e => setTarget(e.target.value)}
            />
            <datalist id="folder-labels">
              {options.map(name => (
                <option key={name} value={name} />
              ))}
            </datalist>
            <input
              maxLength={380}
              placeholder="标签，以逗号分隔"
              value={tags}
              onChange={e => setTags(e.target.value)}
            />
            <button disabled={!selected.length || busy} onClick={organize}>
              应用到所选
            </button>
          </div>
          <p>填写后替换所选截图的分类或标签，留空保留，输入 / 清除。分类不会移动原文件。</p>
          <div className="tray8-bar">
            <b>本机文字索引 · {index?.count || 0} 张</b>
            {index?.running ? (
              <button onClick={() => void change(() => api.textIndex('stop'))}>停止识别</button>
            ) : (
              <>
                <button disabled={paused || busy || !selected.length} onClick={() => build(selected)}>
                  识别所选
                </button>
                <button
                  disabled={paused || busy || !all.some(r => !r.deletedAt)}
                  onClick={() => build(all.filter(r => !r.deletedAt).map(r => r.id))}
                >
                  索引全部
                </button>
              </>
            )}
            <button
              disabled={busy}
              onClick={() => {
                if (confirm('删除全部本机文字索引？截图原图将保留。'))
                  void change(() => api.textIndex('clear'))
              }}
            >
              清除索引
            </button>
          </div>
          <p>{index?.message || '仅主动识别后可按图中文字搜索。移入回收站同时移除对应的索引。'}</p>
        </div>
      )}
    </div>
  )
}
