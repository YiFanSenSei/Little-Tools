import { useEffect, useRef, useState } from 'react'
import type { OcrMode, OcrResult, OcrRegion } from '../../electron/capture-ocr.mjs'
import './OcrPanel.css'

const api = window.electronAPI
const reason = (e: unknown) =>
  String(e instanceof Error ? e.message : e).replace(
    /^Error invoking remote method '[^']+': (?:Error: )?/,
    ''
  )
const modes = [
  ['auto', '自动识别'],
  ['fine', '精细识别'],
  ['windows', 'Windows 识别'],
] as const

export function OcrPanel({ id, image, title }: { id: string; image: string; title: string }) {
  const [result, setResult] = useState<OcrResult>()
  const [text, edit] = useState('')
  const [mode, choose] = useState<OcrMode>('auto')
  const [reading, busy] = useState(true)
  const [message, say] = useState('')
  const [selected, selection] = useState(false)
  const [row, focus] = useState(-1)
  const [zoom, enlarge] = useState(1)
  const [size, dimensions] = useState({ width: 1, height: 1 })
  const editor = useRef<HTMLTextAreaElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const current = useRef('')
  const [region, setRegion] = useState<OcrRegion>()
  const [pending, setPending] = useState<OcrRegion>()
  const [drawing, setDrawing] = useState(false)
  const [draft, setDraft] = useState<OcrRegion>()
  const drag = useRef<{ x: number; y: number; pointer: number } | null>(null)
  const boxes = result?.boxes || []
  const changed = result && text !== result.text
  const aligned = !changed || text.split('\n').length === result.text.split('\n').length
  const weak = [...new Set(boxes.filter((b) => b.uncertain).map((b) => b.row))]

  function cancel() {
    const key = current.current
    if (!key) return
    current.current = ''
    void api.cancelCaptureOCR(key).catch(() => {})
  }
  async function read(next: OcrMode, area?: OcrRegion) {
    if (changed && !confirm('重新识别会替换手动编辑的内容，继续吗？')) return
    cancel()
    const key = (current.current = crypto.randomUUID())
    busy(true)
    setPending(area)
    say('')
    try {
      const value = await api.capturesOCR(id, next, key, area)
      if (current.current !== key) return
      setRegion(area)
      setResult(value)
      edit(value.text)
      selection(false)
      focus(-1)
      if (!value.text)
        say(
          next === 'auto'
            ? '未找到文字，可以尝试精细识别或重新框选。'
            : '未找到可读文字，请检查清晰度或换一种识别方式。'
        )
      else if (value.fallback) say('本机模型不可用，已改用 Windows 识别。')
    } catch (e) {
      if (current.current === key) say(reason(e))
    } finally {
      if (current.current === key) {
        current.current = ''
        setPending(undefined)
        busy(false)
      }
    }
  }
  function clearDrag() {
    drag.current = null
    setDraft(undefined)
    setDrawing(false)
  }
  function position(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    const x = Math.round(((event.clientX - box.left) * size.width) / box.width)
    const y = Math.round(((event.clientY - box.top) * size.height) / box.height)
    return { x: Math.max(0, Math.min(x, size.width)), y: Math.max(0, Math.min(y, size.height)) }
  }
  function begin(event: React.PointerEvent<HTMLDivElement>) {
    if (!drawing || event.button !== 0 || drag.current) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = { ...position(event), pointer: event.pointerId }
    setDraft(undefined)
    say('')
  }
  function move(event: React.PointerEvent<HTMLDivElement>, end = false) {
    const start = drag.current
    if (!start || start.pointer !== event.pointerId) return
    const { x, y } = position(event)
    const box = {
      x: Math.min(x, start.x),
      y: Math.min(y, start.y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    }
    if (!end) {
      setDraft(box)
      return
    }
    drag.current = null
    setDraft(undefined)
    if (box.width < 4 || box.height < 4) {
      say('范围太小，请按住鼠标拖出包含文字的矩形。')
      return
    }
    setDrawing(false)
    void read(mode, box)
  }
  function areaStyle(box: OcrRegion) {
    return {
      left: (100 * box.x) / size.width + '%',
      top: (100 * box.y) / size.height + '%',
      width: (100 * box.width) / size.width + '%',
      height: (100 * box.height) / size.height + '%',
    }
  }
  function selectRegion() {
    if (drawing) {
      clearDrag()
      say('')
      return
    }
    if (reading) {
      cancel()
      busy(false)
      setPending(undefined)
    }
    say('')
    setDrawing(true)
  }
  const frame = drawing ? draft : reading ? pending : region
  useEffect(() => {
    if (!drawing) return
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      clearDrag()
      say('')
    }
    document.addEventListener('keydown', escape, true)
    return () => document.removeEventListener('keydown', escape, true)
  }, [drawing])
  useEffect(() => {
    void read('auto')
    return cancel
  }, [id])
  function locate(index: number, fromImage = false) {
    if (!aligned) {
      say('编辑后行数已变化，点还原可重新对照原图。')
      return
    }
    focus(index)
    if (fromImage) {
      const area = editor.current
      if (!area) return
      const lines = text.split('\n')
      if (index >= lines.length) return
      const start = lines.slice(0, index).reduce((n, l) => n + l.length + 1, 0)
      area.focus()
      area.setSelectionRange(start, start + lines[index].length)
      selection(lines[index].length > 0)
      area.scrollTop = Math.max(
        0,
        index * parseFloat(getComputedStyle(area).lineHeight) - area.clientHeight / 3
      )
      area.scrollLeft = 0
    }
    const selector = '[data-ocr-row="' + index + '"]'
    const mark =
      viewport.current?.querySelector<HTMLElement>(selector + '[data-weak="true"]') ??
      viewport.current?.querySelector<HTMLElement>(selector)
    if (mark) {
      const area = viewport.current!
      const box = mark.getBoundingClientRect()
      const view = area.getBoundingClientRect()
      if (box.top < view.top || box.bottom > view.bottom)
        area.scrollTop += box.top - view.top - area.clientHeight / 3
      if (box.left < view.left || box.right > view.right) area.scrollLeft += box.left - view.left - 8
    }
  }
  async function copy(onlySelection = false) {
    const a = editor.current
    const selection =
      onlySelection && a && a.selectionStart !== a.selectionEnd
        ? text.slice(a.selectionStart, a.selectionEnd)
        : ''
    if (onlySelection && !selection) {
      say('请先选中要复制的文字。')
      return
    }
    try {
      await api.clipboardWrite(selection || text)
      say(selection ? '已复制选中文字' : '已复制全部文字')
    } catch (e) {
      say(reason(e))
    }
  }
  const label = reading
    ? pending
      ? '正在本机识别选区…'
      : '正在本机识别…'
    : result
      ? [
          region ? '选区' : '',
          result.engine,
          result.language,
          result.angle ? '校正 ' + result.angle + '°' : '',
          text ? text.split('\n').length + ' 行' : '',
          result.elapsedMs !== undefined ? (result.elapsedMs / 1000).toFixed(1) + ' 秒' : '',
        ]
          .filter(Boolean)
          .join(' · ')
      : '本机识别'
  return (
    <section className="ocr-sheet" aria-label="图片文字识别">
      <div className="ocr-source">
        <div className="ocr-bar">
          <strong>原图</strong>
          <span>{boxes.length && !region && !drawing ? '点击定位文字' : ''}</span>
          <button
            className="ocr-region"
            disabled={size.width <= 1}
            aria-pressed={drawing}
            onClick={selectRegion}
          >
            {drawing ? '取消框选' : region ? '重新框选' : '框选识别'}
          </button>
          {region && !drawing && (
            <button className="ocr-full" disabled={reading} onClick={() => void read(mode)}>
              识别整图
            </button>
          )}
          <button disabled={zoom === 1} onClick={() => enlarge(1)} aria-label="适应宽度">
            适宽
          </button>
          <button disabled={zoom === 1} onClick={() => enlarge((n) => n - 0.5)} aria-label="缩小原图">
            −
          </button>
          <button disabled={zoom === 4} onClick={() => enlarge((n) => n + 0.5)} aria-label="放大原图">
            ＋
          </button>
        </div>
        {drawing && (
          <p className="ocr-hint" role="status">
            在原图上按住拖动，松开后只识别选区。按 Esc 取消。
          </p>
        )}
        <div className="ocr-viewport" ref={viewport}>
          <div
            className="ocr-page"
            style={{ width: 100 * zoom + '%' }}
            data-drawing={drawing}
            onPointerDown={begin}
            onPointerMove={(event) => move(event)}
            onPointerUp={(event) => move(event, true)}
            onPointerCancel={clearDrag}
            onLostPointerCapture={() => {
              drag.current = null
              setDraft(undefined)
            }}
          >
            <img
              src={image}
              alt={title}
              draggable={false}
              onLoad={(e) =>
                dimensions({ width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight })
              }
            />
            {frame && <div className="ocr-frame" aria-hidden="true" style={areaStyle(frame)} />}
            {!drawing &&
              !reading &&
              size.width > 1 &&
              boxes.map((b, i) => (
                <button
                  tabIndex={-1}
                  key={i}
                  type="button"
                  className="ocr-mark"
                  data-ocr-row={b.row}
                  data-weak={!!b.uncertain}
                  aria-pressed={row === b.row}
                  aria-label={'定位第 ' + (b.row + 1) + ' 行'}
                  title={b.text}
                  style={areaStyle(b)}
                  onClick={() => locate(b.row, true)}
                />
              ))}
          </div>
        </div>
      </div>
      <div className="ocr-result" aria-busy={reading}>
        <div className="ocr-bar">
          <strong>识别结果</strong>
          <select
            aria-label="识别方式"
            disabled={reading}
            value={mode}
            onChange={(e) => choose(e.target.value as OcrMode)}
          >
            {modes.map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
          {reading ? (
            <button
              onClick={() => {
                cancel()
                setPending(undefined)
                busy(false)
                say('已取消识别。')
              }}
            >
              取消
            </button>
          ) : (
            <button disabled={drawing} onClick={() => void read(mode, region)}>
              重新识别
            </button>
          )}
        </div>
        <div className="ocr-meta" role="status">
          {reading && <progress aria-label="文字识别中" />}
          <span>{label}</span>
          {!!weak.length && !reading && !drawing && (
            <button className="ocr-review" onClick={() => locate(weak.find((n) => n > row) ?? weak[0], true)}>
              核对 {weak.length} 行
            </button>
          )}
        </div>
        <textarea
          ref={editor}
          aria-label="本机识别结果"
          readOnly={reading}
          spellCheck={false}
          value={text}
          wrap="off"
          onChange={(e) => {
            edit(e.target.value)
            selection(false)
            focus(-1)
            say('')
          }}
          onSelect={(e) => {
            selection(e.currentTarget.selectionStart !== e.currentTarget.selectionEnd)
            if (aligned)
              locate(e.currentTarget.value.slice(0, e.currentTarget.selectionStart).split('\n').length - 1)
          }}
          placeholder={reading ? '正在分析文字和排版…' : '可编辑识别结果，或切换方式重试。'}
        />
        {message && <p role="status">{message}</p>}
        <div className="ocr-actions">
          <span>{changed ? '已编辑 · 仅本次预览' : '仅在本机处理'}</span>
          {changed && (
            <button
              disabled={reading}
              onClick={() => {
                edit(result.text)
                selection(false)
                say('')
                focus(-1)
              }}
            >
              还原
            </button>
          )}
          {selected && (
            <button disabled={reading} onClick={() => void copy(true)}>
              复制选中
            </button>
          )}
          <button className="ocr-copy" disabled={!text || reading} onClick={() => void copy()}>
            复制全文
          </button>
        </div>
      </div>
    </section>
  )
}
