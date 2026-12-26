import { useEffect, useRef, useState } from 'react'
import type { Group } from '../../electron/workspace.mjs'
import { suggestCategory } from '../../electron/tool-routing.mjs'
import type { CaptureRecord } from '../types'

const api = window.electronAPI
export const reason = (e: unknown) => String(e).split('Error: ').pop() || '请重试'
const routes = [
  ['pdf-kit', '转 PDF'],
  ['image-studio', '压缩图片'],
  ['lan-drop', '发到手机'],
  ['file-shelf', '放到中转站'],
  ['cutout', '去背景'],
  ['screen-text', '识别翻译'],
  ['color-pick', '取色'],
  ['media-lab', '格式转换'],
]
export function Routes({
  ids,
  source = 'gallery',
  warn,
}: {
  ids: string[]
  source?: 'gallery' | 'shelf'
  warn: (message: string) => void
}) {
  const [busy, setBusy] = useState(false)
  async function send(dest: string) {
    setBusy(true)
    try {
      await api.handoff(source, ids, dest)
    } catch (e) {
      warn(reason(e))
    } finally {
      setBusy(false)
    }
  }
  if (!ids.length || !api.handoff) return null
  return (
    <span className="tray8-bar routes10">
      {routes
        .slice(0, ids.length === 1 ? 8 : 4)
        .filter(([id]) => source !== 'shelf' || id !== 'file-shelf')
        .map(([id, label]) => (
          <button
            type="button"
            disabled={busy || ids.length > 48}
            data-route={id}
            key={id}
            title={ids.length > 48 ? '每次最多 48 项' : label}
            onClick={() => void send(id)}
          >
            {source === 'shelf' && id === 'pdf-kit' ? 'PDF 工具' : label}
          </button>
        ))}
    </span>
  )
}
export function Groups({
  ids,
  load,
  warn,
}: {
  ids: string[]
  load: (ids: string[]) => void
  warn: (s: string) => void
}) {
  const [rows, set] = useState<Group[]>([]),
    [title, input] = useState(''),
    [open, show] = useState(false)
  const [pending, busy] = useState(false)
  async function act(action: Parameters<typeof api.groups>[0], group?: Group) {
    if (action === 'delete' && !confirm('移除「' + group?.title + '」？原图会保留。')) return
    if (
      action === 'replace' &&
      !confirm('用当前排序的 ' + ids.length + ' 张图片覆盖「' + group?.title + '」？')
    )
      return
    warn('')
    busy(true)
    try {
      set(await api.groups(action, { key: group?.key, title, ids }))
      if (action === 'save' || action === 'rename') input('')
    } catch (e) {
      warn(reason(e))
    } finally {
      busy(false)
    }
  }
  useEffect(() => {
    if (!open) return
    void act('list')
    return api.onCapturesChanged(() => void act('list'))
  }, [open])
  if (!api.groups) return null
  return (
    <div className="groups10">
      <div className="tray8-bar">
        <button aria-expanded={open} onClick={() => show(!open)}>
          截图工作组 {open ? '▴' : '▾'}
        </button>
      </div>
      {open && (
        <div className="organize-box">
          <div className="tray8-bar">
            <input
              aria-label="工作组名"
              placeholder="输入组名"
              maxLength={40}
              value={title}
              onChange={e => input(e.target.value)}
            />
            <button disabled={!ids.length || pending || !title.trim()} onClick={() => void act('save')}>
              保存选图篮 · {ids.length}
            </button>
          </div>
          <small>只记顺序，重启后可继续。回收站里的截图恢复后会重新归位。清理原图也会影响工作组。</small>
          {rows.map(g => (
            <div key={g.key} className="tray8-bar">
              <strong>{g.title}</strong>
              <span>{g.ids.length} 张</span>
              {g.missing.length > 0 && (
                <small title={'缺少第 ' + g.missing.join('、') + ' 张'}>缺少 {g.missing.length} 张</small>
              )}
              <button
                disabled={!g.ids.length || pending}
                onClick={() => {
                  if (
                    !ids.length ||
                    ids.join() === g.ids.join() ||
                    confirm('用这组截图替换选图篮中的临时内容？')
                  )
                    load(g.ids)
                }}
              >
                放回篮子
              </button>
              <button disabled={!ids.length || pending} onClick={() => void act('replace', g)}>
                更新
              </button>
              <button
                disabled={!title.trim() || pending}
                title="先在上方输入新组名"
                onClick={() => void act('rename', g)}
              >
                重命名
              </button>
              <button disabled={pending} onClick={() => void act('delete', g)}>
                移除
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

type Suggestion = { id: string; label: string; strong: boolean; thumb?: string; checked: boolean }
export function Classify({
  all,
  selected,
  paused,
  feedback,
}: {
  all: CaptureRecord[]
  selected: string[]
  paused: boolean
  feedback: (s: string) => void
}) {
  const [list, show] = useState<Suggestion[]>([]),
    [status, say] = useState(''),
    [busy, lock] = useState(false)
  const run = useRef(0),
    active = useRef(all)
  const reading = useRef('')
  function stopScan() {
    run.current++
    const key = reading.current
    reading.current = ''
    if (key) void api.cancelCaptureOCR(key).catch(() => {})
  }
  active.current = all
  const items = all
    .filter(r => !r.folder && !r.deletedAt && (!selected.length || selected.includes(r.id)))
    .slice(0, 48)
  useEffect(() => {
    if (paused) {
      show([])
      say('')
      lock(false)
    }
    return stopScan
  }, [paused])
  async function scan() {
    const id = ++run.current
    lock(true)
    show([])
    let failed = 0,
      found = 0
    try {
      const thumbs = await api.capturesThumbnails(items.map(r => r.id))
      for (const [i, item] of items.entries()) {
        if (run.current !== id) return
        say('本机识别 ' + (i + 1) + ' / ' + items.length)
        try {
          const key = (reading.current = crypto.randomUUID())
          const { text } = await api.capturesOCR(item.id, 'auto', key).finally(() => {
            if (reading.current === key) reading.current = ''
          })
          if (run.current !== id) return
          const guess = suggestCategory(text)
          if (guess.label) {
            show(prev => [...prev, { id: item.id, ...guess, thumb: thumbs[item.id], checked: guess.strong }])
            found++
          }
        } catch {
          failed++
        }
      }
      if (run.current === id)
        say(
          '建议 ' +
            found +
            ' 张，跳过 ' +
            (items.length - found - failed) +
            ' 张' +
            (failed ? '，有 ' + failed + ' 张识别失败，请单独打开原图重试。' : '。')
        )
    } catch (e) {
      if (run.current === id) feedback(reason(e))
    } finally {
      if (run.current === id) lock(false)
    }
  }
  async function adopt() {
    lock(true)
    const id = ++run.current
    let count = 0
    try {
      for (const label of new Set(list.map(r => r.label))) {
        if (run.current !== id) return
        const ids = list
          .filter(
            r =>
              r.checked &&
              r.label === label &&
              active.current.some(a => a.id === r.id && !a.deletedAt && !a.folder)
          )
          .map(r => r.id)
        if (!ids.length) continue
        await api.capturesUpdate(ids, { folder: label })
        count += ids.length
        show(old => old.filter(r => !ids.includes(r.id)))
      }
      say('已分类 ' + count + ' 张。')
    } catch (e) {
      feedback(reason(e))
    } finally {
      if (run.current === id) lock(false)
    }
  }
  return (
    <section className="sort10">
      <div className="tray8-bar">
        <button disabled={paused || busy || !items.length} onClick={() => void scan()}>
          智能分类 · {selected.length ? '所选' : '最近未分类'} {items.length} 张
        </button>
        {busy && (
          <button
            onClick={() => {
              stopScan()
              lock(false)
              say('已停止')
            }}
          >
            停止
          </button>
        )}
        <small role="status">{status || '本机识字后预览建议，已有分类不变。'}</small>
      </div>
      {!!list.length && (
        <>
          <div className="sort10-grid">
            {list.map(row => (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={row.checked}
                  onChange={() => show(list.map(r => (r === row ? { ...r, checked: !r.checked } : r)))}
                />
                <img src={row.thumb} alt="截图预览" />
                <span>
                  {row.label}
                  <small>{row.strong ? '' : ' · 待确认'}</small>
                </span>
              </label>
            ))}
          </div>
          <div className="tray8-bar">
            <button onClick={() => show(list.map(r => ({ ...r, checked: true })))}>全选建议</button>
            <button disabled={busy || paused || !list.some(r => r.checked)} onClick={() => void adopt()}>
              应用勾选 · {list.filter(r => r.checked).length}
            </button>
            <button
              onClick={() => {
                show([])
                say('')
              }}
              disabled={busy}
            >
              清空建议
            </button>
          </div>
        </>
      )}
    </section>
  )
}
