import { useEffect, useRef, useState } from 'react'
import { sampleRows, alignRows, maxPixels, type Rows } from '../../electron/scroll-match.mjs'
import { colorText } from '../../electron/pixel-tools.mjs'
import type { Region } from '../types'
import './RegionSelector.css'

const api = window.selection
type Dot = { x: number; y: number }
const delay = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const imageOf = (bytes: Uint8Array) =>
  createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }))
function rect(a: Dot, b: Dot) {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(a.x - b.x),
    height: Math.abs(a.y - b.y),
  }
}
export function RegionSelector() {
  const [mode, choose] = useState(''),
    [auto, automatic] = useState(false),
    [box, set] = useState<Region>()
  const [msg, say] = useState('准备画面…'),
    [rolling, start] = useState(false)
  const [pos, move] = useState<Dot>({ x: 0, y: 0 }),
    [hex, color] = useState('')
  const image = useRef<HTMLCanvasElement>(null),
    zoom = useRef<HTMLCanvasElement>(null),
    anchor = useRef<Dot>()
  const stop = useRef(false),
    started = useRef(false)
  useEffect(() => {
    void api
      .start()
      .then(async result => {
        const bmp = await imageOf(result.image)
        const canvas = image.current!
        canvas.width = bmp.width
        canvas.height = bmp.height
        canvas.getContext('2d', { willReadFrequently: true })!.drawImage(bmp, 0, 0)
        bmp.close()
        choose(result.mode)
        automatic(result.automatic)
        say(
          result.mode === 'long'
            ? '框选可滚动区域，双击框内或按 Enter 开始，Esc 结束'
            : result.mode === 'color'
              ? '单击取色 · Esc 取消'
              : '框选文字 · Esc 取消'
        )
      })
      .catch(() => api.close())
    return api.onStop(() => {
      stop.current = true
    })
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (started.current) stop.current = true
        else api.close()
      }
      if (e.key === 'Enter' && box && mode === 'long') void begin(box)
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  async function run() {
    if (image.current) image.current.width = 1
    const joined = document.createElement('canvas'),
      current = document.createElement('canvas')
    const frame = current.getContext('2d', { willReadFrequently: true })!
    const out = joined.getContext('2d')!
    let previous: Rows | undefined,
      number = 0,
      same = 0,
      reason = '已手动停止。'
    try {
      for (let seconds = 2; seconds > 0 && !stop.current; seconds--) {
        say('鼠标留在框内 · ' + seconds + ' 秒后开始')
        await delay(1000)
      }
      while (!stop.current && number < 36) {
        const data = await api.frame(!!previous && auto)
        if (!data || stop.current) {
          reason = '到达上限或已停止。'
          break
        }
        const bmp = await imageOf(data)
        current.width = bmp.width
        current.height = bmp.height
        frame.drawImage(bmp, 0, 0)
        bmp.close()
        const w = current.width,
          h = current.height
        const rows = sampleRows(frame.getImageData(0, 0, w, h).data, w, h)
        if (!previous) {
          joined.width = w
          joined.height = h
          out.drawImage(current, 0, 0)
        } else {
          const match = alignRows(previous, rows)
          if (match.status === 'same') {
            same++
            say(auto ? '检查是否到达底部…' : '请向下滚动少许 · Esc 结束')
            if (auto || same >= 15) {
              reason = auto ? '画面不再变化，已停止。' : '长时间无滚动，已停止。'
              break
            }
            continue
          }
          if (match.status !== 'ok') {
            reason = '重叠不明确，已保留可靠部分。请减少滚动幅度，排除固定栏和动态内容。'
            break
          }
          same = 0
          const length = joined.height + match.shift
          if (w * length > maxPixels || length > 30000) {
            reason = '达到图片尺寸上限，请分段继续。'
            break
          }
          const snapshot = await createImageBitmap(joined)
          joined.height = length
          out.drawImage(snapshot, 0, 0)
          snapshot.close()
          const cut = match.seam
          out.drawImage(current, 0, cut, w, h - cut, 0, length - h + cut, w, h - cut)
        }
        previous = rows
        number++
        if (number === 36) reason = '已达到 36 帧限制。'
        say((auto ? '自动滚动' : '向下滚动') + ' · ' + number + ' 帧 · Esc 停止')
      }
    } catch {
      reason = '选区、窗口或鼠标位置改变，或滚动不可用。请保持前台窗口和光标在选区内。'
    }
    let bytes = new Uint8Array()
    if (number) {
      const result = await new Promise<Blob | null>(resolve => joined.toBlob(resolve, 'image/png'))
      if (result) bytes = new Uint8Array(await result.arrayBuffer())
    }
    await api
      .finish(bytes, (number ? '已合并 ' + number + ' 帧。' : '未取得首帧。') + reason)
      .catch(() => api.close())
  }
  async function begin(selection: Region) {
    if (started.current) return
    if (mode === 'long' && (selection.width < 96 || selection.height < 96)) {
      say('区域至少 96 × 96，请重新框选。')
      return
    }
    started.current = true
    try {
      await api.crop(selection)
      if (mode === 'long') {
        start(true)
        await run()
      }
    } catch (e) {
      say(String(e).split('Error: ').pop() || '请重新框选。')
      started.current = false
    }
  }
  function at(e: React.PointerEvent) {
    const p = {
      x: Math.max(0, Math.min(innerWidth - 1, Math.floor(e.clientX))),
      y: Math.max(0, Math.min(innerHeight - 1, Math.floor(e.clientY))),
    }
    if (mode === 'color' && zoom.current && image.current) {
      const target = image.current,
        ctx = zoom.current.getContext('2d')!
      const x = Math.floor((p.x * target.width) / innerWidth),
        y = Math.floor((p.y * target.height) / innerHeight)
      ctx.clearRect(0, 0, 110, 110)
      ctx.imageSmoothingEnabled = false
      ctx.drawImage(target, x - 5, y - 5, 11, 11, 0, 0, 110, 110)
      const c = ctx.getImageData(55, 55, 1, 1).data
      ctx.strokeStyle = '#222'
      ctx.lineWidth = 3
      ctx.strokeRect(49.5, 49.5, 11, 11)
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1
      ctx.strokeRect(49.5, 49.5, 11, 11)
      color(colorText(c[0], c[1], c[2]).hex)
      move(p)
    }
    return p
  }
  if (rolling)
    return (
      <div className="scroll10">
        <strong>{msg}</strong>
        <button onClick={() => (stop.current = true)}>停止</button>
      </div>
    )
  return (
    <div
      className="region10"
      onPointerDown={e => {
        if (!mode || e.button !== 0) return
        const p = at(e)
        if (
          mode === 'long' &&
          box &&
          p.x > box.x &&
          p.x < box.x + box.width &&
          p.y > box.y &&
          p.y < box.y + box.height
        ) {
          if (e.detail >= 2) void begin(box)
          return
        }
        e.currentTarget.setPointerCapture(e.pointerId)
        anchor.current = p
        set(undefined)
      }}
      onDoubleClick={() => {
        if (box && mode === 'long') void begin(box)
      }}
      onPointerMove={e => {
        const p = at(e)
        if (anchor.current && mode !== 'color') set(rect(anchor.current, p))
      }}
      onPointerUp={e => {
        const p = at(e)
        if (!anchor.current) return
        const next = mode === 'color' ? { ...p, width: 1, height: 1 } : rect(anchor.current, p)
        anchor.current = undefined
        set(next)
        if (mode === 'long')
          say((auto ? '自动滚动' : '手动滚动') + ' · 光标放到选区内，双击框内或按 Enter 开始，Esc 停止')
        else void begin(next)
      }}
    >
      <canvas ref={image} className="region10-bg" />
      {box && mode !== 'color' && (
        <div className="region10-crop" style={{ ...box, left: box.x, top: box.y }} />
      )}
      {mode === 'color' && (
        <div
          className="region10-lens"
          style={{
            left: pos.x > innerWidth - 160 ? pos.x - 144 : pos.x + 18,
            top: pos.y > innerHeight - 184 ? pos.y - 167 : pos.y + 18,
          }}
        >
          <canvas width={110} height={110} ref={zoom} />
          <strong>{hex}</strong>
        </div>
      )}
      <div className="region10-tip">{msg}</div>
    </div>
  )
}
