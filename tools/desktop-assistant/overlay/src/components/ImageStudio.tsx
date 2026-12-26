import { useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import { seam, privateBoxes } from './composition.mjs'
import type { CaptureRecord } from '../types'

function stripes(image: HTMLImageElement, vertical: boolean) {
  const probe = document.createElement('canvas')
  const length = vertical ? image.height : image.width
  probe.width = vertical ? 64 : length
  probe.height = vertical ? length : 64
  const ctx = probe.getContext('2d')!
  ctx.drawImage(image, 0, 0, probe.width, probe.height)
  const data = ctx.getImageData(0, 0, probe.width, probe.height).data
  const buffer = new Uint8Array(length * 64)
  for (let y = 0; y < length; y++)
    for (let x = 0; x < 64; x++) {
      const i = (vertical ? y * 64 + x : x * length + y) * 4
      buffer[y * 64 + x] = Math.round(data[i] * 0.3 + data[i + 1] * 0.55 + data[i + 2] * 0.15)
    }
  return buffer
}

type Point = { x: number; y: number }
const tools = { arrow: '箭头', box: '矩形', text: '文字', mosaic: '马赛克', cover: '遮盖', crop: '裁剪' }
type Tool = keyof typeof tools
type Mark = { tool: Tool; from: Point; to: Point; color: string; size: number; text: string }
type Props = { records: CaptureRecord[]; onClose: () => void; onSaved: (id: string) => void }
const sizeError = '总尺寸过大，请减少张数或先裁剪。单边最多 30000 像素，总计不超过 3200 万像素。'
const errorText = (error: unknown) =>
  String(error).replace(/^Error: Error invoking remote method '[^']+': (?:Error: )?|^Error: /, '')

function layout(images: { width: number; height: number }[], vertical: boolean) {
  const width = images.reduce((w, i) => (vertical ? Math.max(w, i.width) : w + i.width), 0)
  const height = images.reduce((h, i) => (vertical ? h + i.height : Math.max(h, i.height)), 0)
  if (width <= 0 || height <= 0 || Math.max(width, height) > 30000 || width * height > 32000000)
    throw new Error(sizeError)
  return { width, height }
}

function rectangle(mark: Mark) {
  return {
    x: Math.min(mark.from.x, mark.to.x),
    y: Math.min(mark.from.y, mark.to.y),
    width: Math.abs(mark.from.x - mark.to.x),
    height: Math.abs(mark.from.y - mark.to.y),
  }
}

function paint(canvas: HTMLCanvasElement, mark: Mark) {
  const { x, y, width, height } = rectangle(mark)
  const { from, to, size, color, tool } = mark
  const ctx = canvas.getContext('2d')!
  if (tool === 'crop') {
    const area = ctx.getImageData(x, y, width, height)
    canvas.width = width
    canvas.height = height
    ctx.putImageData(area, 0, 0)
    return
  }
  ctx.save()
  ctx.lineWidth = size
  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineJoin = ctx.lineCap = 'round'
  if (tool === 'box') ctx.strokeRect(x, y, width, height)
  if (tool === 'cover') ctx.fillRect(x, y, width, height)
  if (tool === 'text') {
    ctx.font = 'bold ' + (size * 5 + 10) + 'px "Microsoft YaHei",sans-serif'
    ctx.textBaseline = 'top'
    ctx.fillText(mark.text, from.x, from.y)
  }
  if (tool === 'arrow') {
    const direction = Math.atan2(to.y - from.y, to.x - from.x)
    const length = Math.min(7 * size, Math.hypot(to.y - from.y, to.x - from.x) * 0.5)
    ctx.beginPath()
    ctx.moveTo(from.x, from.y)
    ctx.lineTo(to.x, to.y)
    for (const sign of [-1, 1]) {
      ctx.moveTo(to.x, to.y)
      ctx.lineTo(
        to.x - length * Math.cos(direction + sign * 0.48),
        to.y - length * Math.sin(direction + sign * 0.48)
      )
    }
    ctx.stroke()
  }
  if (tool === 'mosaic') {
    const temp = document.createElement('canvas')
    temp.width = Math.max(1, Math.round(width / (size * 4)))
    temp.height = Math.max(1, Math.round(height / (size * 4)))
    temp.getContext('2d')!.drawImage(canvas, x, y, width, height, 0, 0, temp.width, temp.height)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(temp, x, y, width, height)
  }
  ctx.restore()
}

export function ImageStudio({ records, onClose, onSaved }: Props) {
  const modal = useRef<HTMLDialogElement>(null)
  const output = useRef<HTMLCanvasElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const [order, setOrder] = useState(records)
  const [images, setImages] = useState<Record<string, HTMLImageElement>>({})
  const [vertical, setVertical] = useState(true)
  const [tool, setTool] = useState<Tool>('arrow')
  const [joins, adjust] = useState<number[]>([])
  const [hint, inform] = useState('')
  const [scanning, scan] = useState(false)
  const [marks, setMarks] = useState<Mark[]>([])
  const [text, setText] = useState('')
  const [color, setColor] = useState('#ff4545')
  const [size, setSize] = useState(5)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [zoom, setZoom] = useState(false)
  const [dimensions, setDimensions] = useState('')
  const [error, setError] = useState('')
  const drag = useRef<Mark | null>(null)
  const reading = useRef('')
  const stitched = records.length > 1

  useEffect(() => {
    const element = modal.current!
    element.showModal()
    let live = true
    async function load() {
      if (records.length > 24) throw new Error('每次最多拼接 24 张。')
      if (records.reduce((n, item) => n + item.width * item.height, 0) > 32000000) throw new Error(sizeError)
      const result: Record<string, HTMLImageElement> = {}
      let pixels = 0
      for (const record of records) {
        if (!live) return
        const image = new Image()
        const source = await window.electronAPI.capturesImage(record.id)
        await new Promise<void>((resolve, reject) => {
          image.onload = () => resolve()
          image.onerror = () => reject(new Error('原图无法解码，请移除损坏的图片后重试。'))
          image.src = source
        })
        pixels += image.width * image.height
        if (pixels > 32000000) throw new Error(sizeError)
        result[record.id] = image
      }
      if (live) setImages(result)
    }
    void load()
      .catch(e => {
        if (live) setError(errorText(e))
      })
      .finally(() => {
        if (live) setLoading(false)
      })
    return () => {
      live = false
      if (reading.current) void window.electronAPI.cancelCaptureOCR(reading.current).catch(() => {})
      reading.current = ''
      element.close()
    }
  }, [records])

  useEffect(() => {
    if (!images[order[0].id] || !output.current || !overlay.current) return
    const canvas = output.current
    setDimensions('')
    drag.current = null
    try {
      const ordered = order.map(record => images[record.id])
      const { width, height } = layout(
        ordered.map((img, i) => ({
          width: img.width - (vertical ? 0 : joins[i] || 0),
          height: img.height - (vertical ? joins[i] || 0 : 0),
        })),
        vertical
      )
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')!
      if (stitched) {
        ctx.fillStyle = '#fff'
        ctx.fillRect(0, 0, width, height)
      }
      let offset = 0
      for (const [i, image] of ordered.entries()) {
        const crop = joins[i] || 0
        const dx = vertical ? 0 : crop,
          dy = vertical ? crop : 0
        const w = image.width - dx,
          h = image.height - dy
        ctx.drawImage(image, dx, dy, w, h, vertical ? 0 : offset, vertical ? offset : 0, w, h)
        offset += vertical ? h : w
      }
      for (const mark of marks) paint(canvas, mark)
      overlay.current.width = canvas.width
      overlay.current.height = canvas.height
      setDimensions(canvas.width + ' × ' + canvas.height)
      setError('')
    } catch (e) {
      setError(errorText(e))
    }
  }, [images, order, vertical, marks, stitched, joins])

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = event.currentTarget
    const rect = canvas.getBoundingClientRect()
    return {
      x: Math.max(
        0,
        Math.min(canvas.width, Math.round(((event.clientX - rect.left) * canvas.width) / rect.width))
      ),
      y: Math.max(
        0,
        Math.min(canvas.height, Math.round(((event.clientY - rect.top) * canvas.height) / rect.height))
      ),
    }
  }
  function clearDraft() {
    drag.current = null
    const canvas = overlay.current!
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height)
  }
  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !dimensions || saving || scanning || drag.current) return
    const at = point(event)
    const draft = { tool, from: at, to: at, color, size, text }
    if (tool === 'text') {
      if (!text.trim()) return setError('请先输入文字，再点击图片放置。')
      setMarks(previous => [...previous, draft])
      return
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    drag.current = draft
  }
  function move(event: PointerEvent<HTMLCanvasElement>) {
    const draft = drag.current
    if (!draft) return
    draft.to = point(event)
    const canvas = event.currentTarget
    canvas.getContext('2d')!.clearRect(0, 0, canvas.width, canvas.height)
    if (draft.tool === 'mosaic' || draft.tool === 'crop')
      paint(canvas, { ...draft, tool: 'box', size: 2, color: '#00c992' })
    else paint(canvas, draft)
  }
  function finish(event: PointerEvent<HTMLCanvasElement>) {
    const draft = drag.current
    if (!draft) return
    draft.to = point(event)
    clearDraft()
    const { width, height } = rectangle(draft)
    if (draft.tool === 'arrow' ? !width && !height : !width || !height) return
    setMarks(previous => [...previous, draft])
  }
  function reorder(index: number, direction: number) {
    const next = order.slice()
    const [record] = next.splice(index, 1)
    next.splice(index + direction, 0, record)
    adjust([])
    inform('')
    setOrder(next)
  }
  function detect() {
    const values = order.map(r => stripes(images[r.id], vertical))
    const overlaps = values.map((value, i) => {
      if (!i) return 0
      const before = images[order[i - 1].id],
        after = images[order[i].id]
      if (vertical ? before.width !== after.width : before.height !== after.height) return 0
      return seam(values[i - 1], value)
    })
    adjust(overlaps)
    inform('已匹配 ' + overlaps.filter(Boolean).length + ' 处接缝，未匹配部分保留原图。可逐项调节重叠像素。')
  }
  async function suggest() {
    if (stitched || scanning || marks.length) return
    scan(true)
    const key = (reading.current = crypto.randomUUID())
    try {
      const { boxes } = await window.electronAPI.capturesOCR(records[0].id, 'auto', key)
      if (reading.current !== key || !output.current) return
      const regions = privateBoxes(boxes, output.current!.width, output.current!.height)
      setMarks(
        regions.map(r => ({
          tool: 'cover',
          from: { x: r.x, y: r.y },
          to: { x: r.x + r.width, y: r.y + r.height },
          color: '#141922',
          size: 1,
          text: '',
        }))
      )
      inform('已遮盖 ' + regions.length + ' 行疑似敏感信息。识别可能遗漏或误判，请检查后再保存。')
    } catch (e) {
      if (reading.current === key) setError(errorText(e))
    } finally {
      if (reading.current === key) {
        reading.current = ''
        scan(false)
      }
    }
  }
  function changeDirection(v: boolean) {
    if (v !== vertical) {
      adjust([])
      inform('')
      setVertical(v)
    }
  }
  const undo = () => setMarks(old => old.slice(0, -1))
  async function save() {
    if (!output.current || !dimensions || saving) return
    setSaving(true)
    try {
      const data = output.current.toDataURL('image/png')
      const id = await window.electronAPI.capturesDerived(data, stitched)
      onSaved(id)
    } catch (e) {
      setError(errorText(e))
      setSaving(false)
    }
  }

  return (
    <dialog
      className="studio"
      aria-label="图片工作台"
      ref={modal}
      onCancel={e => {
        e.preventDefault()
        if (!saving) onClose()
      }}
      onKeyDown={e => {
        if (e.ctrlKey && e.key.toLowerCase() === 'z' && !(e.target instanceof HTMLInputElement)) {
          e.preventDefault()
          undo()
        }
      }}
    >
      <header>
        <strong>{stitched ? '拼接图片' : '编辑截图'}</strong>
        <span>{dimensions || (loading ? '正在读取原图…' : '')}</span>
        <button onClick={onClose} disabled={saving}>
          取消
        </button>
        <button
          className="capture-primary"
          disabled={saving || !dimensions || (!stitched && !marks.length)}
          onClick={() => void save()}
        >
          {saving ? '保存中…' : '另存为新截图'}
        </button>
      </header>
      <div className="studio-tools">
        {(Object.keys(tools) as Tool[]).map(key => (
          <button key={key} aria-pressed={tool === key} onClick={() => setTool(key)}>
            {tools[key]}
          </button>
        ))}
        <input type="color" aria-label="画笔颜色" value={color} onChange={e => setColor(e.target.value)} />
        <select aria-label="标注大小" value={size} onChange={e => setSize(Number(e.target.value))}>
          <option value="2">细</option>
          <option value="5">中</option>
          <option value="9">粗</option>
          <option value="16">特粗</option>
        </select>
        {tool === 'text' && (
          <input
            placeholder="输入后点图放置"
            maxLength={180}
            value={text}
            onChange={e => setText(e.target.value)}
          />
        )}
        {!stitched && (
          <button
            disabled={!!marks.length || saving || loading || scanning || !dimensions}
            title="原图识别，会遮盖整行，请核查"
            onClick={() => void suggest()}
          >
            {scanning ? '正在识别…' : '建议遮挡'}
          </button>
        )}
        <button disabled={!marks.length} onClick={undo}>
          撤销
        </button>
        <button
          disabled={!marks.length}
          onClick={() => {
            setMarks([])
            inform('')
          }}
        >
          重置
        </button>
        <button onClick={() => setZoom(!zoom)}>{zoom ? '适应窗口' : '原始尺寸'}</button>
      </div>
      <div className="studio-body">
        {stitched && (
          <aside>
            <div className="studio-direction">
              <button aria-pressed={vertical} disabled={!!marks.length} onClick={() => changeDirection(true)}>
                纵向
              </button>
              <button
                aria-pressed={!vertical}
                disabled={!!marks.length}
                onClick={() => changeDirection(false)}
              >
                横向
              </button>
            </div>
            <div className="studio-direction">
              <button disabled={!!marks.length || loading || !images[order[0].id]} onClick={detect}>
                智能去重
              </button>
              <button
                disabled={!!marks.length || !joins.length}
                onClick={() => {
                  adjust([])
                  inform('')
                }}
              >
                还原
              </button>
            </div>
            {order.map((record, index) => (
              <section key={record.id}>
                {index > 0 && images[record.id] && (
                  <label className="seam8">
                    重叠
                    <input
                      type="number"
                      aria-label={'第' + (index + 1) + '张重叠像素'}
                      min="0"
                      max={(vertical ? images[record.id].height : images[record.id].width) - 1}
                      disabled={!!marks.length}
                      value={joins[index] || 0}
                      onChange={e => {
                        const n = Math.max(
                          0,
                          Math.min(Number(e.target.max), Math.round(Number(e.target.value)))
                        )
                        adjust(old => {
                          const copy = old.slice()
                          copy[index] = n
                          return copy
                        })
                      }}
                    />{' '}
                    px
                  </label>
                )}
                <div className="studio-order">
                  <span title={record.title}>
                    {index + 1}. {record.title}
                  </span>
                  <button
                    aria-label={'前移第' + (index + 1) + '张'}
                    disabled={!!marks.length || !index}
                    onClick={() => reorder(index, -1)}
                  >
                    ↑
                  </button>
                  <button
                    aria-label={'后移第' + (index + 1) + '张'}
                    disabled={!!marks.length || index === order.length - 1}
                    onClick={() => reorder(index, 1)}
                  >
                    ↓
                  </button>
                </div>
              </section>
            ))}
            {!!marks.length && <p>重置标注后可以重新排序。</p>}
          </aside>
        )}
        <div className={'studio-sheet' + (zoom ? ' zoom' : '')}>
          <div className="studio-stage" style={{ visibility: dimensions ? 'visible' : 'hidden' }}>
            <canvas ref={output} />
            <canvas
              ref={overlay}
              aria-label="在此拖动画笔"
              onPointerDown={begin}
              onPointerMove={move}
              onPointerUp={finish}
              onPointerCancel={clearDraft}
              onLostPointerCapture={clearDraft}
            />
          </div>
        </div>
      </div>
      <footer role="status" className={error ? 'capture-error' : ''}>
        {error ||
          hint ||
          (tool === 'text'
            ? '输入文字后点击图片放置。'
            : tool === 'mosaic'
              ? '拖动选取马赛克区域。敏感内容建议用不透明的「遮盖」。'
              : '在图上按住拖动。Ctrl + Z 撤销，保存后原图仍在。')}
      </footer>
    </dialog>
  )
}
