import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CaptureRecord, CaptureState, MainTarget } from '../types'
import { CapturePreferences, pauseLabel } from './CapturePreferences'
import { ImageStudio } from './ImageStudio'
import './Captures.css'
import { Basket, Organize } from './LibraryExtras'
import { Routes } from './Workflow'
import './LibraryExtras.css'

const pageSize = 24
const tabs = { all: '全部截图', favorites: '已收藏', trash: '回收站' }
type Tab = keyof typeof tabs
const timeFormatter = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
const formatTime = (time: number) => timeFormatter.format(time)
const formatBytes = (bytes: number) =>
  bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`
const errorText = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ''
  )
const emptyRecords: CaptureRecord[] = []

export function Captures({ target }: { target?: MainTarget }) {
  const [state, setState] = useState<CaptureState | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [tab, setTab] = useState<Tab>('all')
  const [query, setQuery] = useState('')
  const [folder, setFolder] = useState('')
  const [textMatches, setTextMatches] = useState(new Set<string>())
  const [revision, bump] = useState(0)
  useEffect(() => {
    let mounted = true
    if (!query.trim() || !window.electronAPI.searchOCR) {
      setTextMatches(new Set())
      return
    }
    const timer = setTimeout(() => {
      void window.electronAPI
        .searchOCR(query)
        .then(ids => {
          if (mounted) setTextMatches(new Set(ids))
        })
        .catch(() => {
          if (mounted) setTextMatches(new Set())
        })
    }, 160)
    return () => {
      mounted = false
      clearTimeout(timer)
    }
  }, [query, revision])
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [previewId, setPreviewId] = useState<string | null>(null)
  const [loaded, setLoaded] = useState<{ id: string; image?: string; error?: string } | null>(null)
  const [title, setTitle] = useState('')
  const [page, setPage] = useState(0)
  const [busy, setBusy] = useState(false)
  const [topmost, setTopmost] = useState(false)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [more, setMore] = useState(false)
  const [usingBasket, setUsingBasket] = useState(false)
  const [preferences, setPreferences] = useState(false)
  const [studio, setStudio] = useState<CaptureRecord[] | null>(null)
  const [ocr, setOcr] = useState<{ id: string; text: string; language: string } | null>(null)
  const [burst, setBurst] = useState(false)
  const [duplicates, setDuplicates] = useState<string[][] | null>(null)
  const [session, setSession] = useState('')
  const paused = pauseLabel(state?.settings.pausedUntil)
  const appliedTarget = useRef(-1)
  const retriedTarget = useRef(-1)
  const requestId = useRef(0)
  const pageCheck = useRef<HTMLInputElement>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const all = state?.records || emptyRecords
  useEffect(() => {
    if (state && folder && !all.some(r => !r.deletedAt && (r.folder || '/') === folder)) {
      setFolder('')
      setPage(0)
    }
  }, [all, state, folder])
  const sessions = useMemo(() => {
    const groups: { first: number; last: number; ids: string[] }[] = []
    for (const record of all) {
      if (record.deletedAt) continue
      const last = groups[groups.length - 1]
      if (!last || last.last - record.timestamp > 120000)
        groups.push({ first: record.timestamp, last: record.timestamp, ids: [record.id] })
      else {
        last.last = record.timestamp
        last.ids.push(record.id)
      }
    }
    return groups.filter(group => group.ids.length > 1)
  }, [all])
  const visible = useMemo(() => {
    const search = query.trim().toLowerCase()
    const group = burst ? sessions.find(s => s.ids.includes(session)) || sessions[0] : null
    const inGroup = new Set(group?.ids)
    const matches = new Map(duplicates?.flatMap((ids, index) => ids.map(id => [id, index] as const)))
    const result = all.filter(record => {
      if (burst && !inGroup.has(record.id)) return false
      if (duplicates && !matches.has(record.id)) return false
      if (tab === 'trash' ? !record.deletedAt : record.deletedAt) return false
      if (tab === 'favorites' && !record.favorite) return false
      if (folder && folder !== (record.folder || '/')) return false
      return (
        !search ||
        textMatches.has(record.id) ||
        [record.title, formatTime(record.timestamp), record.folder, ...(record.tags || [])]
          .join(' ')
          .toLowerCase()
          .includes(search)
      )
    })
    return duplicates ? result.sort((a, b) => (matches.get(a.id) || 0) - (matches.get(b.id) || 0)) : result
  }, [all, tab, query, burst, sessions, session, duplicates, folder, textMatches])
  const pages = Math.max(1, Math.ceil(visible.length / pageSize))
  const currentPage = Math.min(page, pages - 1)
  const shown = visible.slice(currentPage * pageSize, (currentPage + 1) * pageSize)
  const thumbKey = shown.map(record => record.id).join(',')
  useEffect(() => {
    const ids = thumbKey.split(',').filter(Boolean)
    let live = true
    if (ids.length)
      void window.electronAPI
        .capturesThumbnails(ids)
        .then(value => {
          if (live) setThumbs(value)
        })
        .catch(() => {
          if (live) setThumbs({})
        })
    return () => {
      live = false
    }
  }, [thumbKey])
  const checkedCount = shown.filter(record => selected.has(record.id)).length
  const selectedIds = visible.filter(record => selected.has(record.id)).map(record => record.id)
  const previewIndex = visible.findIndex(record => record.id === previewId)
  const preview = visible[previewIndex]
  const image = loaded?.id === previewId ? loaded?.image : null
  const imageError = loaded?.id === previewId ? loaded?.error : null
  const counts = {
    all: all.filter(record => !record.deletedAt).length,
    favorites: all.filter(record => !record.deletedAt && record.favorite).length,
    trash: all.filter(record => record.deletedAt).length,
  }

  const refresh = useCallback(async () => {
    const request = ++requestId.current
    try {
      const value = await window.electronAPI.capturesGet()
      if (requestId.current === request) setState(value)
    } catch (cause) {
      if (requestId.current === request) setError(errorText(cause))
    }
  }, [])

  useEffect(() => {
    const refreshVisible = () => {
      if (!document.hidden) void refresh()
    }
    const seen = () => {
      if (document.hasFocus()) void window.electronAPI.petMarkSeen().catch(() => {})
    }
    const off = window.electronAPI.onCapturesChanged(refreshVisible)
    document.addEventListener('visibilitychange', refreshVisible)
    window.addEventListener('focus', seen)
    seen()
    void refresh()
    return () => {
      requestId.current++
      off()
      document.removeEventListener('visibilitychange', refreshVisible)
      window.removeEventListener('focus', seen)
    }
  }, [refresh])

  useEffect(() => {
    if (!target || !state || appliedTarget.current === target.nonce) return
    const record = state.records.find(item => item.id === target.id && !item.deletedAt)
    // Navigation may arrive before the hidden window's visibility refresh.
    // Fetch once for a newly captured image instead of consuming the target early.
    if (target.id && !record && retriedTarget.current !== target.nonce) {
      retriedTarget.current = target.nonce
      void refresh()
      return
    }
    if (target.compose) {
      const set = target.compose
        .map(id => all.find(r => r.id === id && !r.deletedAt))
        .filter((r): r is CaptureRecord => !!r)
      if (set.length !== target.compose.length && retriedTarget.current !== target.nonce) {
        retriedTarget.current = target.nonce
        void refresh()
        return
      }
      if (set.length === target.compose.length && set.length > 1) setStudio(set)
    }
    if (target.edit && record) setStudio([record])
    if (target.ocr && record)
      void window.electronAPI
        .capturesOCR(record.id)
        .then(value => setOcr({ id: record.id, ...value }))
        .catch(error => setError(errorText(error)))
    setFolder('')
    appliedTarget.current = target.nonce
    if (target.settings) setPreferences(true)
    setBurst(false)
    setDuplicates(null)
    setTab(target.filter === 'favorites' ? 'favorites' : 'all')
    setQuery('')
    setPage(0)
    setSelected(new Set())
    setNotice('')
    setError(target.id && !record ? '这张截图已移除，请在回收站中查看。' : '')
    setPreviewId(target.edit ? null : record?.id || null)
    setTitle(record?.title || '')
  }, [target, state, refresh])

  useEffect(() => {
    if (pageCheck.current) pageCheck.current.indeterminate = checkedCount > 0 && checkedCount < shown.length
  }, [checkedCount, shown.length])

  useEffect(() => {
    if (!previewId || previewIndex < 0) {
      setPreviewId(null)
      dialog.current?.close()
      return
    }
    if (!dialog.current?.open) dialog.current?.showModal()
    setPage(Math.floor(previewIndex / pageSize))
  }, [previewId, previewIndex])

  useEffect(() => {
    setOcr(null)
    setLoaded(null)
    if (!previewId) return
    let live = true
    void window.electronAPI
      .capturesImage(previewId)
      .then(value => {
        if (live) setLoaded({ id: previewId, image: value })
      })
      .catch(cause => {
        if (live) setLoaded({ id: previewId, error: errorText(cause) })
      })
    return () => {
      live = false
    }
  }, [previewId])

  const action = async (task: () => Promise<unknown>, success?: string) => {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await task()
      if (success) setNotice(success)
    } catch (cause) {
      setError(errorText(cause))
    } finally {
      setBusy(false)
    }
  }

  const changePageSelection = (checked: boolean) => {
    setSelected(previous => {
      const next = new Set(previous)
      for (const record of shown) {
        if (checked) next.add(record.id)
        else next.delete(record.id)
      }
      return next
    })
  }
  const toggle = (id: string) =>
    setSelected(previous => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const chooseTab = (next: Tab) => {
    setBurst(false)
    setDuplicates(null)
    setFolder('')
    setTab(next)
    setSelected(new Set())
    setPage(0)
  }
  const update = async (
    ids: string[],
    patch: { title?: string; favorite?: boolean; deletedAt?: number | null }
  ) => {
    const updated = await window.electronAPI.capturesUpdate(ids, patch)
    setState(updated)
    if (patch.deletedAt !== undefined || (tab === 'favorites' && patch.favorite === false)) {
      setSelected(previous => {
        const next = new Set(previous)
        for (const id of ids) next.delete(id)
        return next
      })
    }
  }
  const exportImages = (ids: string[]) =>
    action(async () => {
      const result = await window.electronAPI.capturesExport(ids)
      if (result) setNotice(`已导出 ${result.count} 张原图到新建文件夹`)
    })
  const emptyTrash = () =>
    action(async () => {
      const updated = await window.electronAPI.capturesEmptyTrash()
      setState(updated)
      if (!updated.records.some(record => record.deletedAt)) {
        setSelected(new Set())
        setNotice('已清空回收站')
      }
    })
  const openPreview = (record: CaptureRecord) => {
    setPreviewId(record.id)
    setTitle(record.title)
    setNotice('')
    setError('')
  }
  const movePreview = (direction: number) => {
    const next = visible[previewIndex + direction]
    if (next && !busy) openPreview(next)
  }
  const copyImage = (id: string) =>
    action(() => window.electronAPI.capturesCopy(id), '已复制原图，可以直接粘贴')
  const selectNewView = (value: string) => {
    setQuery(value)
    setSelected(new Set())
    setPage(0)
  }

  const privacy = (until: number) =>
    action(
      async () => {
        setState(await window.electronAPI.capturesConfigure({ pausedUntil: until }))
      },
      until ? '图片和文字自动收集均已暂停' : '已恢复之前的设置，暂停期间的内容不会补录'
    )
  const findDuplicates = () =>
    action(async () => {
      const { groups, missing } = await window.electronAPI.capturesDuplicates()
      chooseTab('all')
      selectNewView('')
      if (groups.length) setDuplicates(groups)
      setNotice(
        (groups.length
          ? '找到 ' + groups.length + ' 组文件内容完全相同的截图，按组排列，请手动选择多余项。'
          : '没有找到内容相同的截图。') +
          (missing.length ? ' 跳过 ' + missing.length + ' 张缺失或无法读取的原图。' : '')
      )
    })
  const nativeDrag = (id: string, deleted: boolean) => (event: React.DragEvent) => {
    event.preventDefault()
    if (deleted) return
    const ids = selectedIds.includes(id) ? selectedIds : [id]
    if (ids.length > 48) {
      setError('一次最多拖出 48 张，更多请用批量导出。')
      return
    }
    window.electronAPI.capturesDrag(ids)
  }
  return (
    <section className="capture-page">
      <div className="capture-heading">
        <div>
          <h1>截图收纳</h1>
          <p>
            <kbd>Win</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> 连续截图，收集时也会保存复制的图片。
          </p>
        </div>
        <div className="capture-head-actions">
          <button
            disabled={!!paused || busy}
            onClick={() => void window.electronAPI.workOpen('long-shot').catch(e => setError(errorText(e)))}
          >
            滚动长截图
          </button>
          {typeof window.electronAPI.recordOpen === 'function' && (
            <button
              disabled={busy || !!paused}
              onClick={() => void action(() => window.electronAPI.recordOpen())}
            >
              选区录屏
            </button>
          )}
          <button
            className="capture-primary"
            disabled={busy}
            onClick={() => void action(() => window.electronAPI.capturesSnipping())}
          >
            ＋ 截一张
          </button>
        </div>
      </div>
      <div className="capture-monitor">
        <div>
          <span
            className={!paused && state?.settings.enabled ? 'capture-indicator' : 'capture-indicator paused'}
          />
          <strong>{paused || (state?.settings.enabled ? '正在收集新图片' : '图片收集已暂停')}</strong>
          <span data-history={!!state?.settings.textEnabled && !paused}>
            {!paused && state?.settings.textEnabled ? '文字历史已开启 · 仅本机' : '仅本机保存'}
          </span>
        </div>
        {paused ? (
          <button disabled={busy} onClick={() => void privacy(0)}>
            恢复之前的设置
          </button>
        ) : (
          <div>
            <select
              aria-label="隐私暂停"
              value=""
              disabled={busy || !state}
              onChange={e => {
                const minutes = Number(e.target.value)
                void privacy(minutes < 0 ? -1 : Date.now() + minutes * 60000)
              }}
            >
              <option disabled value="">
                隐私暂停
              </option>
              <option value="10">全部暂停 10 分钟</option>
              <option value="60">全部暂停 1 小时</option>
              <option value="-1">暂停至手动恢复</option>
            </select>
            <button
              disabled={busy || !state}
              onClick={() =>
                void action(async () => {
                  setState(await window.electronAPI.capturesConfigure({ enabled: !state?.settings.enabled }))
                })
              }
            >
              {state?.settings.enabled ? '暂停收集' : '继续收集'}
            </button>
          </div>
        )}
      </div>
      <div className="library8">
        {tab !== 'trash' && (
          <>
            <Basket selected={selectedIds} paused={!!paused} onUseOrder={setUsingBasket} />
            <Organize
              all={all}
              selected={selectedIds}
              folder={folder}
              choose={name => {
                setFolder(name)
                selectNewView('')
              }}
              feedback={setNotice}
              revision={() => bump(v => v + 1)}
              paused={!!paused}
            />
          </>
        )}
        <div className="capture-controls">
          <button disabled={!state || busy} onClick={() => setPreferences(true)}>
            图库设置
          </button>
          <button
            type="button"
            aria-expanded={more}
            aria-controls="gallery-options"
            onClick={() => setMore(v => !v)}
          >
            更多操作 {more ? '▴' : '▾'}
          </button>
        </div>
      </div>
      <div className="capture-options" id="gallery-options" hidden={!more}>
        <button
          disabled={busy}
          onClick={() =>
            void action(async () => {
              setState(await window.electronAPI.capturesImport())
            }, '已导入当前剪贴板图片')
          }
        >
          导入当前图片
        </button>
        <button
          disabled={busy}
          onClick={() =>
            void action(async () => {
              const message = await window.electronAPI.capturesFolder()
              if (message) throw new Error(message)
            })
          }
        >
          打开数据目录
        </button>
        <button disabled={!counts.all || busy} onClick={() => void findDuplicates()}>
          查找重复
        </button>
        <label>
          <input
            type="checkbox"
            disabled={busy}
            checked={topmost}
            onChange={event => {
              const checked = event.target.checked
              void action(async () => setTopmost(await window.electronAPI.capturesTopmost(checked)))
            }}
          />{' '}
          窗口置顶
        </label>
        <label>
          <input
            type="checkbox"
            disabled={!!paused || busy || !state}
            checked={state?.settings.textEnabled || false}
            onChange={event => {
              const checked = event.target.checked
              void action(async () =>
                setState(await window.electronAPI.capturesConfigure({ textEnabled: checked }))
              )
            }}
          />{' '}
          {paused ? '文字历史已暂停' : '同时记录文字历史'}
        </label>
        {window.electronAPI.pinControl && (
          <div className="tray8-bar">
            <button
              onClick={() =>
                void action(async () => setNotice(await window.electronAPI.pinControl('toggle')))
              }
            >
              显隐全部贴图
            </button>
            <button
              onClick={() =>
                void action(async () => setNotice(await window.electronAPI.pinControl('unlock')))
              }
            >
              解除穿透
            </button>
          </div>
        )}
      </div>
      <div className="capture-notice" role="status" aria-live="polite">
        {state?.warning && <div className="capture-error">{state.warning}</div>}
        {error ? (
          <span className="capture-error">{error}</span>
        ) : (
          notice || state?.message || '拖动缩略图发送原图，选中多张可拼接。预览支持贴图、标注和本机文字识别。'
        )}
      </div>
      <div className="capture-filter">
        <div role="group" aria-label="截图分类">
          {(Object.keys(tabs) as Tab[]).map(key => (
            <button
              key={key}
              aria-pressed={!burst && !duplicates && tab === key}
              className={!burst && !duplicates && tab === key ? 'active' : ''}
              onClick={() => chooseTab(key)}
            >
              {tabs[key]} <small>{counts[key]}</small>
            </button>
          ))}
          {!!sessions.length && (
            <button
              aria-pressed={burst}
              className={burst ? 'active' : ''}
              onClick={() => {
                chooseTab('all')
                setBurst(true)
                setSession(sessions[0].ids[0])
                selectNewView('')
              }}
            >
              连拍 <small>{sessions.length}</small>
            </button>
          )}
          {duplicates && (
            <button className="active" onClick={() => chooseTab('all')}>
              重复项 ×
            </button>
          )}
        </div>
        <input
          type="search"
          aria-label="搜索截图"
          placeholder="搜名称、标签或图中文字"
          title="可搜索名称、标签、时间与已索引的图中文字"
          value={query}
          onChange={event => selectNewView(event.target.value)}
        />
      </div>
      {burst && (
        <div className="capture-burst">
          <select
            aria-label="连拍组"
            value={(sessions.find(s => s.ids.includes(session)) || sessions[0])?.ids[0] || ''}
            onChange={e => {
              setSession(e.target.value)
              selectNewView('')
            }}
          >
            {sessions.map(s => (
              <option key={s.ids[0]} value={s.ids[0]}>
                {formatTime(s.last)} – {formatTime(s.first)} · {s.ids.length} 张
              </option>
            ))}
          </select>
          <span>相邻间隔不超过 2 分钟的截图归为一组</span>
          <button onClick={() => setSelected(new Set(visible.map(r => r.id)))}>选择整组</button>
        </div>
      )}
      <div className={'capture-selection' + (selectedIds.length ? ' has-items' : '')}>
        <label>
          <input
            type="checkbox"
            ref={pageCheck}
            disabled={!shown.length || busy}
            checked={shown.length > 0 && checkedCount === shown.length}
            onChange={event => changePageSelection(event.target.checked)}
          />{' '}
          选择本页
        </label>
        <span>
          已选 {selectedIds.length} 张{selectedIds.length > 48 ? ' · 每次最多传 48 张' : ''}
        </span>
        {!!selectedIds.length && (
          <button disabled={busy} onClick={() => setSelected(new Set())}>
            取消选择
          </button>
        )}
        {tab === 'trash' ? (
          <>
            <button
              disabled={!selectedIds.length || busy}
              onClick={() => void action(() => update(selectedIds, { deletedAt: null }), '截图已恢复')}
            >
              恢复所选
            </button>
            <button
              className="capture-danger"
              disabled={busy || !counts.trash}
              onClick={() => void emptyTrash()}
            >
              清空回收站…
            </button>
          </>
        ) : (
          <>
            <button
              disabled={selectedIds.length < 2 || selectedIds.length > 24 || busy}
              title="选择 2 至 24 张截图拼接"
              onClick={() => setStudio(visible.filter(item => selected.has(item.id)).reverse())}
            >
              拼接图片
            </button>
            <button disabled={!selectedIds.length || busy} onClick={() => void exportImages(selectedIds)}>
              批量导出原图
            </button>
            <button
              className="capture-danger"
              disabled={!selectedIds.length || busy}
              onClick={() =>
                void action(() => update(selectedIds, { deletedAt: Date.now() }), '已移入回收站，可随时恢复')
              }
            >
              移入回收站
            </button>
          </>
        )}
        {tab !== 'trash' && !paused && !usingBasket && selectedIds.length > 0 && (
          <Routes ids={selectedIds.slice().reverse()} warn={setError} />
        )}
      </div>
      <div className="capture-grid">
        {shown.map(record => (
          <article className={`capture-card ${selected.has(record.id) ? 'selected' : ''}`} key={record.id}>
            <div className="capture-thumb">
              <button
                className="capture-image-button"
                onClick={() => openPreview(record)}
                aria-label={`预览 ${record.title}`}
              >
                {thumbs[record.id] || record.thumbnail ? (
                  <img
                    src={thumbs[record.id] || record.thumbnail}
                    alt={record.title}
                    loading="lazy"
                    draggable={!record.deletedAt}
                    onDragStart={nativeDrag(record.id, !!record.deletedAt)}
                  />
                ) : (
                  <span>点击查看原图</span>
                )}
                {duplicates && (
                  <small className="dup-label">
                    第 {1 + duplicates.findIndex(group => group.includes(record.id))} 组
                  </small>
                )}
              </button>
              <input
                aria-label={`选择 ${record.title}`}
                className="capture-check"
                type="checkbox"
                disabled={busy}
                checked={selected.has(record.id)}
                onChange={() => toggle(record.id)}
              />
              <button
                className={`capture-star ${record.favorite ? 'saved' : ''}`}
                disabled={busy}
                aria-pressed={record.favorite}
                aria-label={record.favorite ? '取消收藏' : '收藏截图'}
                onClick={() => void action(() => update([record.id], { favorite: !record.favorite }))}
              >
                {record.favorite ? '★' : '☆'}
              </button>
            </div>
            <div className="capture-card-body">
              <button className="capture-title" onClick={() => openPreview(record)}>
                {record.title}
              </button>
              {record.folder || record.tags?.length ? (
                <small className="capture-labels">
                  {[record.folder, ...(record.tags || []).map(t => '#' + t)].filter(Boolean).join(' · ')}
                </small>
              ) : null}
              <p>
                {formatTime(record.timestamp)}{' '}
                <span>
                  {record.width} × {record.height}
                </span>
              </p>
              <div className="capture-card-actions">
                {record.deletedAt ? (
                  <button
                    disabled={busy}
                    onClick={() => void action(() => update([record.id], { deletedAt: null }), '截图已恢复')}
                  >
                    恢复
                  </button>
                ) : (
                  <>
                    <button disabled={busy} onClick={() => void copyImage(record.id)}>
                      复制原图
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void action(
                          () => window.electronAPI.capturesPin(record.id),
                          '已贴到桌面，按 Esc 关闭'
                        )
                      }
                    >
                      贴图
                    </button>
                    <button disabled={busy} onClick={() => void exportImages([record.id])}>
                      导出
                    </button>
                    <button
                      disabled={busy}
                      aria-label="移入回收站"
                      onClick={() =>
                        void action(() => update([record.id], { deletedAt: Date.now() }), '已移入回收站')
                      }
                    >
                      ⌫
                    </button>
                  </>
                )}
              </div>
            </div>
          </article>
        ))}
      </div>
      {!shown.length && (
        <div className="capture-empty">
          <div>▧</div>
          <h2>
            {query
              ? '没有匹配的截图'
              : tab === 'trash'
                ? '回收站是空的'
                : tab === 'favorites'
                  ? '把常用截图收藏起来'
                  : '让下一张截图留在这里'}
          </h2>
          <p>
            {tab === 'all' && !query
              ? '开启收集后按 Win+Shift+S，连续截多张都能在这里找到。'
              : '换一个分类或搜索词试试。'}
          </p>
        </div>
      )}
      <div className="capture-footer">
        <span>
          {visible.length} 张 · 本机占用 {formatBytes(state?.bytes || 0)} /{' '}
          {formatBytes(state?.maxBytes || 0)}（含回收站）
        </span>
        <div>
          <button disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>
            上一页
          </button>
          <span>
            {currentPage + 1} / {pages}
          </span>
          <button disabled={currentPage >= pages - 1} onClick={() => setPage(currentPage + 1)}>
            下一页
          </button>
        </div>
      </div>
      <dialog
        ref={dialog}
        className="capture-dialog"
        aria-label="截图原图预览"
        onCancel={() => setPreviewId(null)}
        onClick={event => {
          if (event.target === event.currentTarget) setPreviewId(null)
        }}
        onKeyDown={event => {
          if (
            event.target instanceof HTMLInputElement ||
            event.target instanceof HTMLTextAreaElement ||
            event.ctrlKey ||
            event.altKey ||
            event.metaKey
          )
            return
          if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
            event.preventDefault()
            movePreview(event.key === 'ArrowLeft' ? -1 : 1)
          }
        }}
      >
        {preview && (
          <div className="capture-preview">
            <div className="capture-preview-header">
              <h2>原图预览</h2>
              <div className="capture-preview-nav">
                <button disabled={busy || previewIndex <= 0} onClick={() => movePreview(-1)}>
                  ← 上一张
                </button>
                <span aria-live="polite">
                  {previewIndex + 1} / {visible.length}
                </span>
                <button disabled={busy || previewIndex >= visible.length - 1} onClick={() => movePreview(1)}>
                  下一张 →
                </button>
              </div>
              <button onClick={() => setPreviewId(null)} aria-label="关闭预览">
                关闭 ×
              </button>
            </div>
            <div className="capture-preview-image">
              {imageError ? (
                <p className="capture-error" role="alert">
                  {imageError}
                </p>
              ) : image ? (
                <img
                  key={preview.id}
                  draggable={!preview.deletedAt}
                  onDragStart={nativeDrag(preview.id, !!preview.deletedAt)}
                  src={image}
                  alt={preview.title}
                  onError={() => setLoaded({ id: preview.id, error: '原图无法显示，请检查图片文件。' })}
                />
              ) : (
                <p>正在读取原图…</p>
              )}
            </div>
            <div className="capture-preview-bottom">
              <input
                aria-label="截图名称"
                maxLength={100}
                value={title}
                onChange={event => setTitle(event.target.value)}
              />
              <button
                disabled={busy}
                onClick={() => void action(() => update([preview.id], { title }), '名称已保存')}
              >
                保存名称
              </button>
              {!preview.deletedAt && (
                <button disabled={busy || !!imageError} onClick={() => void copyImage(preview.id)}>
                  复制原图
                </button>
              )}
              {!preview.deletedAt && (
                <>
                  <button
                    disabled={busy || !image}
                    onClick={() =>
                      void action(
                        () => window.electronAPI.capturesPin(preview.id),
                        '已贴到桌面，拖动边缘缩放，按 Esc 关闭'
                      )
                    }
                  >
                    贴图到桌面
                  </button>
                  <button disabled={busy || !image} onClick={() => setStudio([preview])}>
                    标注与裁剪
                  </button>
                  <button
                    disabled={busy || !image}
                    onClick={() =>
                      void action(async () => {
                        setOcr({ id: preview.id, ...(await window.electronAPI.capturesOCR(preview.id)) })
                      })
                    }
                  >
                    {busy ? '处理中…' : '识别文字'}
                  </button>
                </>
              )}
              <span>{formatBytes(preview.bytes)}</span>
            </div>
            {ocr && ocr.id === preview.id && (
              <div className="ocr-result">
                <textarea
                  aria-label="本机识别结果"
                  value={ocr.text}
                  readOnly
                  placeholder="没有识别到文字，请尝试先裁剪。"
                />
                <div>
                  <span>{ocr.language} · 仅在本机识别</span>
                  <button
                    disabled={!ocr.text || busy}
                    onClick={() =>
                      void action(() => window.electronAPI.clipboardWrite(ocr.text), '已复制识别结果')
                    }
                  >
                    复制文字
                  </button>
                  <button onClick={() => setOcr(null)}>收起</button>
                </div>
              </div>
            )}
            {(error || notice) && (
              <div
                className={error ? 'capture-preview-note capture-error' : 'capture-preview-note'}
                role="status"
              >
                {error || notice}
              </div>
            )}
          </div>
        )}
      </dialog>
      {preferences && state && (
        <CapturePreferences state={state} apply={setState} close={() => setPreferences(false)} />
      )}
      {studio && (
        <ImageStudio
          records={studio}
          onClose={() => setStudio(null)}
          onSaved={id => {
            setStudio(null)
            setPreviewId(null)
            chooseTab('all')
            selectNewView('')
            setNotice('已保存为新截图，原图保留。')
            void refresh()
            if (!id) setError('无法确认保存结果，请检查图库。')
          }}
        />
      )}
    </section>
  )
}
