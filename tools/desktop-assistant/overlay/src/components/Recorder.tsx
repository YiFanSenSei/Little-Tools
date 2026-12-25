import { useEffect, useRef, useState } from 'react'
import { GIFEncoder, quantize, applyPalette } from 'gifenc'
import type { Region } from '../types'
import './Recorder.css'

const api = window.recorder
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const fmt = (ms: number) =>
  String(Math.floor(ms / 60000)).padStart(2, '0') + ':' + String(Math.floor(ms / 1000) % 60).padStart(2, '0')

export function Recorder() {
  const [box, select] = useState<Region | null>(null),
    [type, format] = useState<'gif' | 'mp4'>('mp4')
  const [state, phase] = useState('select'),
    [msg, note] = useState('拖动选择区域，Esc 退出。只保存选区画面，不录音。')
  const [time, elapsed] = useState(0)
  const start = useRef<{ x: number; y: number } | null>(null)
  const source = useRef<MediaStream | null>(null),
    out = useRef<MediaStream | null>(null)
  const cancelled = useRef(false),
    finish = useRef(false),
    bytes = useRef<Uint8Array | null>(null)
  const limit = type === 'mp4' ? 180 : 15
  const close = () => {
    cancelled.current = true
    finish.current = true
    stopTracks()
    api.close()
  }
  function stopTracks() {
    for (const stream of [source.current, out.current]) stream?.getTracks().forEach(t => t.stop())
  }
  const liveState = useRef(state)
  liveState.current = state
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (liveState.current === 'record') finish.current = true
        else close()
      }
    }
    window.addEventListener('keydown', press)
    return () => {
      window.removeEventListener('keydown', press)
      stopTracks()
    }
  }, [])
  async function save() {
    if (!bytes.current) return
    try {
      if (await api.save(type, bytes.current)) close()
      else {
        phase('save')
        note('尚未保存')
      }
    } catch (e) {
      phase('save')
      note(String(e).split('Error: ').pop()!)
    }
  }
  async function begin() {
    if (!box || box.width < 36 || box.height < 36 || state !== 'select') return
    const area = { ...box },
      vw = innerWidth,
      vh = innerHeight
    phase('start')
    note('正在准备，Esc 取消')
    try {
      const live = await navigator.mediaDevices.getDisplayMedia({ audio: false, video: { frameRate: 24 } })
      source.current = live
      if (cancelled.current) {
        stopTracks()
        return
      }
      const video = document.createElement('video')
      video.srcObject = live
      video.muted = true
      await video.play()
      if (Math.abs(video.videoWidth / video.videoHeight - vw / vh) > 0.03)
        throw Error('屏幕尺寸已变化，请重新框选。')
      const sx = video.videoWidth / vw,
        sy = video.videoHeight / vh
      const w = area.width * sx,
        h = area.height * sy
      const ratio = Math.min(1, (type === 'mp4' ? 1920 : 760) / Math.max(w, h))
      const canvas = document.createElement('canvas')
      canvas.width = Math.max(2, Math.floor((w * ratio) / 2) * 2)
      canvas.height = Math.max(2, Math.floor((h * ratio) / 2) * 2)
      const ctx = canvas.getContext('2d', { willReadFrequently: type === 'gif' })!
      api.roll(type)
      for (const second of [3, 2, 1]) {
        if (cancelled.current) return
        note(second + ' 秒后开始 · ' + canvas.width + ' × ' + canvas.height)
        await pause(1000)
      }
      if (cancelled.current) return
      const parts: Blob[] = []
      let recorder: MediaRecorder | undefined,
        end: Promise<void> | undefined,
        error = '',
        length = 0
      const gif = type === 'gif' ? GIFEncoder() : null
      if (!gif) {
        out.current = canvas.captureStream(24)
        const mimeType = ['video/mp4', 'video/mp4;codecs=vp9'].find(m => MediaRecorder.isTypeSupported(m))
        if (!mimeType) throw Error('当前系统无法编码 MP4，请尝试 GIF。')
        recorder = new MediaRecorder(out.current, { mimeType, videoBitsPerSecond: 4800000 })
        recorder.ondataavailable = e => {
          length += e.data.size
          parts.push(e.data)
          if (length >= 190 * 1024 ** 2) finish.current = true
        }
        recorder.onerror = () => {
          finish.current = true
          error = 'MP4 编码失败，请改用 GIF。'
        }
        end = new Promise(resolve => {
          recorder!.onstop = () => resolve()
        })
        recorder.start(1000)
      }
      phase('record')
      const began = performance.now()
      let frames = 0
      while (!finish.current && performance.now() - began < limit * 1000 && live.active) {
        const now = performance.now()
        if (video.videoWidth !== Math.round(sx * vw) || video.videoHeight !== Math.round(sy * vh)) {
          error = '屏幕尺寸在录制时发生改变，请重新框选。'
          break
        }
        ctx.drawImage(video, area.x * sx, area.y * sy, w, h, 0, 0, canvas.width, canvas.height)
        if (gif) {
          const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data
          const palette = quantize(data, 128, { format: 'rgb444' })
          gif.writeFrame(applyPalette(data, palette, 'rgb444'), canvas.width, canvas.height, {
            palette,
            delay: 130,
            repeat: 0,
          })
        }
        frames++
        elapsed(now - began)
        await pause(Math.max(1, (gif ? 130 : 42) - (performance.now() - now)))
      }
      phase('finish')
      note('正在处理选区…')
      if (recorder && recorder.state !== 'inactive') recorder.stop()
      stopTracks()
      api.ended()
      if (cancelled.current) return
      if (!frames || error) throw Error(error || '无画面，录制已取消。')
      if (gif) {
        gif.finish()
        bytes.current = gif.bytes()
      } else {
        await end
        bytes.current = new Uint8Array(await new Blob(parts).arrayBuffer())
      }
      if (!bytes.current.length) throw Error('视频为空，请重试或改用 GIF。')
      await save()
    } catch (e) {
      note(String(e).split('Error: ').pop()!)
      phase('error')
    } finally {
      stopTracks()
      api.ended()
    }
  }
  return (
    <div className={'rec8 ' + state}>
      {state === 'select' && (
        <div
          className="rec8-zone"
          onPointerDown={e => {
            if (e.button !== 0) return
            start.current = { x: e.clientX, y: e.clientY }
            e.currentTarget.setPointerCapture(e.pointerId)
            select(null)
          }}
          onPointerMove={e => {
            if (!start.current) return
            const { x, y } = start.current,
              dx = Math.max(0, Math.min(innerWidth, e.clientX)),
              dy = Math.max(0, Math.min(innerHeight, e.clientY))
            select({
              x: Math.min(dx, x),
              y: Math.min(dy, y),
              width: Math.abs(dx - x),
              height: Math.abs(dy - y),
            })
          }}
          onPointerUp={() => (start.current = null)}
          onPointerCancel={() => (start.current = null)}
        >
          {box && (
            <div style={{ left: box.x, top: box.y, width: box.width, height: box.height }}>
              <b>
                {box.width} × {box.height}
              </b>
            </div>
          )}
        </div>
      )}
      <div className="rec8-actions">
        {state === 'select' ? (
          <>
            <span>{msg}</span>
            <select value={type} onChange={e => format(e.target.value as 'mp4' | 'gif')}>
              <option value="mp4">MP4 · 最长 3 分钟</option>
              <option value="gif">GIF · 最长 15 秒</option>
            </select>
            <button disabled={!box || box.width < 36 || box.height < 36} onClick={() => void begin()}>
              开始录制
            </button>
          </>
        ) : state === 'record' ? (
          <>
            <b>
              ● {type.toUpperCase()} {fmt(time)} / {fmt(limit * 1000)}
            </b>
            <button onClick={() => (finish.current = true)}>停止并保存</button>
          </>
        ) : (
          <>
            <span title={msg}>{msg}</span>
            {state === 'save' && <button onClick={() => void save()}>另存</button>}
          </>
        )}
        <button onClick={close}>{['record', 'save'].includes(state) ? '放弃' : '关闭'}</button>
      </div>
    </div>
  )
}
