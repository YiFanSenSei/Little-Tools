import { useEffect, useRef, useState } from 'react'
import { colorText, brush, type Point } from '../../electron/pixel-tools.mjs'
import { Translate } from './Translate'
import { reason } from './Workflow'
const api = window.electronAPI
const historyKey = 'assistant-picked-colors'
type Color = ReturnType<typeof colorText>

export async function canvasFrom(blob: Blob, max = 16000000) {
  const bitmap = await createImageBitmap(blob)
  try {
    if (
      !bitmap.width ||
      !bitmap.height ||
      bitmap.width * bitmap.height > max ||
      Math.max(bitmap.width, bitmap.height) > 30000
    )
      throw Error('图片过大，请先缩小或裁剪。')
    const canvas = document.createElement('canvas')
    canvas.width = bitmap.width
    canvas.height = bitmap.height
    canvas.getContext('2d', { willReadFrequently: true })!.drawImage(bitmap, 0, 0)
    return canvas
  } finally {
    bitmap.close()
  }
}
export async function pngBytes(canvas: HTMLCanvasElement) {
  const blob = await new Promise<Blob>((ok, no) =>
    canvas.toBlob((b) => (b ? ok(b) : no(Error('图片生成失败，请缩小选区。'))), 'image/png')
  )
  return new Uint8Array(await blob.arrayBuffer())
}
export function fromBlob(bytes: Uint8Array) {
  return new Blob([new Uint8Array(bytes)], { type: 'image/png' })
}
export function ImageDesk({ id, token }: { id: string; token?: string }) {
  const cut = id === 'cutout',
    pick = id === 'color-pick',
    ocr = id === 'screen-text'
  const picker = useRef<HTMLInputElement>(null)
  const [origin, setOrigin] = useState('')
  const [msg, say] = useState(''),
    [source, set] = useState<HTMLCanvasElement>(),
    [version, bump] = useState(0)
  const [busy, lock] = useState(false),
    [mode, setMode] = useState('seed')
  const [radius, change] = useState(22),
    [tolerance, threshold] = useState(34),
    [feather, soften] = useState(12)
  const [values, colors] = useState<Color[]>(() => {
    if (!pick) return []
    try {
      const old = JSON.parse(localStorage.getItem(historyKey) || '[]')
      return Array.isArray(old)
        ? old.filter((c) => /^#[a-f0-9]{6}$/i.test(c?.hex) && typeof c?.rgb === 'string').slice(0, 24)
        : []
    } catch {
      return []
    }
  })
  const [hover, hint] = useState<Color>()
  const canvas = useRef<HTMLCanvasElement>(null),
    zoom = useRef<HTMLCanvasElement>(null)
  const pixels = useRef<ImageData>(),
    mask = useRef<Uint8ClampedArray>(),
    undo = useRef<Uint8ClampedArray[]>([])
  const engine = useRef<Worker>(),
    seed = useRef<Point | null>(null),
    last = useRef<Point>(),
    used = useRef(false)
  const live = useRef(true)
  const [step, count] = useState(0),
    [showOriginal, compare] = useState(false)
  const saveColors = (next: Color[]) => {
    colors(next)
    try {
      localStorage.setItem(historyKey, JSON.stringify(next))
    } catch {
      say('本次的色值未能保存。')
    }
  }
  function saveColor(data: Uint8Array | Uint8ClampedArray | number[]) {
    const c = colorText(data[0], data[1], data[2])
    saveColors([c, ...values.filter((v) => v.hex !== c.hex)].slice(0, 24))
    hint(c)
    say('已采样 ' + c.hex + '，点击色值复制。')
  }
  function draw(original = false) {
    const src = pixels.current,
      display = canvas.current,
      alpha = mask.current
    if (!src || !display) return
    const ctx = display.getContext('2d')!
    if (original || !alpha) {
      ctx.putImageData(src, 0, 0)
      return
    }
    const image = ctx.getImageData(0, 0, display.width, display.height)
    image.data.set(src.data)
    for (let n = 0; n < alpha.length; n++) image.data[4 * n + 3] = alpha[n]
    ctx.putImageData(image, 0, 0)
  }
  function checkpoint() {
    if (!mask.current) return
    const cap = Math.min(12, Math.max(2, Math.floor(32000000 / mask.current.length)))
    undo.current = [...undo.current.slice(1 - cap), mask.current.slice()]
    count(undo.current.length)
  }
  function remove(point: Point | null = null, first = false) {
    const src = pixels.current
    if (!src) return
    if (!first) checkpoint()
    seed.current = point
    compare(false)
    lock(true)
    say('正在本机分析边缘…')
    engine.current?.terminate()
    const worker = (engine.current = new Worker(new URL('./matte-worker.ts', import.meta.url), {
      type: 'module',
    }))
    const finish = (message: string) => {
      worker.terminate()
      engine.current = undefined
      lock(false)
      say(message)
    }
    worker.onmessage = ({ data }) => {
      if (!live.current || engine.current !== worker) return
      if (data.error) {
        finish(data.error)
        return
      }
      mask.current = data.mask
      draw()
      finish('可点选背景重新计算，或用画笔擦除、恢复局部。')
    }
    worker.onerror = () => finish('背景分析失败，请重新选择图片。')
    worker.postMessage({ pixels: src.data, w: src.width, h: src.height, tolerance, feather, pick: point })
  }
  async function load(blob: Blob, label = blob instanceof File ? blob.name : '屏幕选区') {
    lock(true)
    say('')
    try {
      const photo = await canvasFrom(blob, ocr ? 32_000_000 : undefined)
      if (!live.current) return
      setOrigin(label)
      set(photo)
      bump((n) => n + 1)
      seed.current = null
      mask.current = undefined
      undo.current = []
      count(0)
      compare(false)
      hint(undefined)
      if (canvas.current) {
        canvas.current.width = photo.width
        canvas.current.height = photo.height
        if (ocr) canvas.current.getContext('2d')!.drawImage(photo, 0, 0)
        else {
          pixels.current = photo.getContext('2d')!.getImageData(0, 0, photo.width, photo.height)
          draw()
        }
      }
      if (cut) remove(null, true)
      else lock(false)
    } catch (e) {
      say(
        e instanceof Error && e.message.includes('图片过大')
          ? e.message
          : '无法解码图片，请换用 PNG、JPG 或 WebP。'
      )
      lock(false)
    }
  }
  useEffect(() => {
    live.current = true
    if (token && !used.current) {
      used.current = true
      lock(true)
      void api
        .imageInbox(id, token)
        .then((data) => load(fromBlob(data.bytes), data.label))
        .catch((e) => {
          lock(false)
          say(reason(e))
        })
    }
    return () => {
      live.current = false
      engine.current?.terminate()
      engine.current = undefined
    }
  }, [id, token])
  useEffect(() => {
    if (!ocr || busy) return
    const paste = (event: ClipboardEvent) => {
      const file = Array.from(event.clipboardData?.files || []).find((f) => f.type.startsWith('image/'))
      if (!file) return
      event.preventDefault()
      void load(file, '粘贴的图片')
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  }, [ocr, busy])
  async function select() {
    lock(true)
    try {
      const selected = await api.region(pick ? 'color' : 'text')
      if (selected?.color) saveColor(selected.color)
      if (selected?.image) await load(fromBlob(selected.image))
    } catch (e) {
      say(reason(e))
    } finally {
      lock(false)
    }
  }
  function point(e: React.PointerEvent<HTMLCanvasElement>) {
    const c = e.currentTarget,
      b = c.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(c.width - 1, Math.floor(((e.clientX - b.left) * c.width) / b.width))),
      y: Math.max(0, Math.min(c.height - 1, Math.floor(((e.clientY - b.top) * c.height) / b.height))),
    }
  }
  function stroke(p: Point) {
    const alpha = mask.current,
      src = pixels.current
    if (!alpha || !src) return
    const a = last.current || p
    const n = Math.max(1, Math.ceil(Math.hypot(a.x - p.x, a.y - p.y) / (radius * 0.4)))
    for (let i = 1; i <= n; i++)
      brush(
        alpha,
        src.data,
        src.width,
        src.height,
        a.x + ((p.x - a.x) * i) / n,
        a.y + ((p.y - a.y) * i) / n,
        radius,
        mode === 'restore'
      )
    last.current = p
    draw()
  }
  function press(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!source || busy || showOriginal) return
    const p = point(e)
    if (pick) saveColor(source.getContext('2d')!.getImageData(p.x, p.y, 1, 1).data)
    else if (cut) {
      if (mode === 'seed') remove(p)
      else {
        checkpoint()
        e.currentTarget.setPointerCapture(e.pointerId)
        stroke(p)
      }
    }
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!source || busy || showOriginal) return
    const p = point(e)
    if (pick && zoom.current) {
      const ctx = zoom.current.getContext('2d')!
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, 110, 110)
      ctx.drawImage(source, p.x - 5, p.y - 5, 11, 11, 0, 0, 110, 110)
      ctx.strokeStyle = '#111'
      ctx.lineWidth = 3
      ctx.strokeRect(49.5, 49.5, 11, 11)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      ctx.strokeRect(49.5, 49.5, 11, 11)
      const c = source.getContext('2d')!.getImageData(p.x, p.y, 1, 1).data
      hint(colorText(c[0], c[1], c[2]))
    } else if (cut && last.current && e.currentTarget.hasPointerCapture(e.pointerId)) stroke(p)
  }
  async function copy(text: string) {
    try {
      await api.clipboardWrite(text)
      say('已复制 ' + text)
    } catch {
      say('剪贴板忙，请重试。')
    }
  }
  async function save() {
    if (!canvas.current) return
    try {
      if (await api.workSave('png', await pngBytes(canvas.current))) say('已保存透明 PNG 副本。')
    } catch (e) {
      say(reason(e))
    }
  }
  return (
    <>
      <section
        className="station10"
        onDrop={(e) => {
          e.preventDefault()
          const f = e.dataTransfer.files[0]
          if (f && !busy) void load(f)
        }}
        onDragOver={(e) => e.preventDefault()}
      >
        <div className="bar10">
          {!cut && (
            <button className="go" disabled={busy} onClick={() => void select()}>
              {pick ? '从屏幕取色' : '框选屏幕文字'}
            </button>
          )}
          <input
            hidden
            ref={picker}
            aria-label="选择图片"
            type="file"
            accept="image/*"
            disabled={busy}
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void load(f)
              e.target.value = ''
            }}
          />
          <button
            disabled={busy}
            className={cut && !source ? 'go' : ''}
            onClick={() => picker.current?.click()}
          >
            {source ? '换一张图' : '选择图片'}
          </button>
          {source ? (
            <>
              <strong className="origin10" title={origin}>
                {origin}
              </strong>
              <small>
                {source.width} × {source.height}
              </small>
            </>
          ) : (
            <small>或直接拖入图片</small>
          )}
        </div>
        {!source && (
          <p>
            {cut
              ? '优先去掉与边缘相连的近似背景，适合白底商品、图标和证件照。复杂照片可手动修整。'
              : pick
                ? '点击屏幕像素或图片上的点取样。按 Esc 取消。'
                : '框选、拖入或按 Ctrl+V 粘贴图片即可离线识字。安装对应语言包后会自动翻译。'}
          </p>
        )}
        {cut && source && (
          <>
            <div className="bar10">
              <label>
                容差{' '}
                <input
                  type="range"
                  min="1"
                  max="150"
                  value={tolerance}
                  onChange={(e) => threshold(Number(e.target.value))}
                />
                {tolerance}
              </label>
              <label>
                柔边{' '}
                <input
                  type="range"
                  min="0"
                  max="50"
                  value={feather}
                  onChange={(e) => soften(Number(e.target.value))}
                />
                {feather}
              </label>
              <button disabled={busy} onClick={() => remove(seed.current)}>
                重新计算
              </button>
              <button disabled={busy} onClick={() => remove()}>
                自动取背景
              </button>
            </div>
            <div className="bar10">
              {[
                ['seed', '点选背景'],
                ['erase', '擦除'],
                ['restore', '恢复'],
              ].map(([key, name]) => (
                <button key={key} disabled={busy} aria-pressed={mode === key} onClick={() => setMode(key)}>
                  {name}
                </button>
              ))}
              {mode !== 'seed' && (
                <label>
                  半径{' '}
                  <input
                    type="range"
                    min="2"
                    max="140"
                    value={radius}
                    onChange={(e) => change(Number(e.target.value))}
                  />
                  {radius}
                </label>
              )}
              <button
                disabled={!step || busy || showOriginal}
                onClick={() => {
                  mask.current = undo.current.pop()
                  count(undo.current.length)
                  draw()
                }}
              >
                撤销
              </button>
              <button
                disabled={busy}
                aria-pressed={showOriginal}
                onClick={() => {
                  draw(!showOriginal)
                  compare(!showOriginal)
                }}
              >
                {showOriginal ? '显示结果' : '对比原图'}
              </button>
              <button className="go" disabled={busy || showOriginal} onClick={() => void save()}>
                导出透明 PNG
              </button>
            </div>
          </>
        )}
        <div className="picture10" hidden={!source}>
          <canvas
            ref={canvas}
            onPointerDown={press}
            onPointerMove={move}
            onPointerUp={() => (last.current = undefined)}
            onLostPointerCapture={() => (last.current = undefined)}
            onPointerCancel={() => (last.current = undefined)}
            style={{ cursor: ocr ? 'default' : 'crosshair', maxHeight: ocr ? '22vh' : '48vh' }}
          />
        </div>
        {pick && (
          <div className="bar10">
            <canvas ref={zoom} className="zoom10" width={110} height={110} hidden={!source} />
            {hover && (
              <>
                <span className="sample10" style={{ background: hover.hex }} />
                <strong>
                  {hover.hex} · {hover.rgb}
                </strong>
              </>
            )}
          </div>
        )}
        {msg && <p role="status">{msg}</p>}
      </section>
      {pick && (
        <section className="station10">
          <div className="bar10">
            <h3>最近取色 · {values.length} / 24</h3>
            <button
              disabled={!values.length}
              onClick={() => {
                saveColors([])
                hint(undefined)
                say('已清空本机色值历史。')
              }}
            >
              清空历史
            </button>
          </div>
          {values.map((c) => (
            <div key={c.hex} className="bar10">
              <span className="sample10" style={{ background: c.hex }} />
              <button onClick={() => void copy(c.hex)}>{c.hex}</button>
              <button onClick={() => void copy(c.rgb)}>{c.rgb}</button>
              <button onClick={() => saveColors(values.filter((v) => v.hex !== c.hex))}>移除</button>
            </div>
          ))}
        </section>
      )}
      {ocr && <Translate picture={source} request={version} />}
    </>
  )
}
