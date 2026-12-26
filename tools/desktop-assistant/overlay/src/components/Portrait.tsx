import { useEffect, useRef, useState } from 'react'
import type { ArtView } from './PetArtwork'
import { clipFor, drawCel, sheets, timeline } from './portrait-motion.mjs'
import { useReducedMotion } from './PetMotion'
import { compileTrack, sampleTrack } from './pet-timing.mjs'
import './Portrait.css'

type Props = {
  id: string
  name: string
  preview: boolean
  view: ArtView
  asset: (folder: string, name: string) => string
}

// Cache only the active pet's sheets and the stills visible in the selector.
const images = new Map<string, Promise<HTMLImageElement>>()
function getSheet(src: string) {
  let entry = images.get(src)
  if (!entry) {
    const img = new Image()
    img.src = src
    entry = img.decode().then(() => {
      if (img.naturalWidth !== 1448 || img.naturalHeight !== 1086) throw Error('动作图尺寸不匹配')
      return img
    })
    images.set(src, entry)
    if (images.size > 8) images.delete(images.keys().next().value!)
    entry.catch(() => {
      if (images.get(src) === entry) images.delete(src)
    })
  }
  return entry
}

export function Portrait({ id, name, preview, view, asset }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [error, report] = useState(false)
  const reduced = useReducedMotion()
  const clip = preview || reduced ? 'still' : clipFor(id, view)
  const { clothes, expression, eco } = view
  const gaze = clip === 'idle' ? view.gaze || 0 : 0
  const sequence = ['idle', 'sleep', 'walk', 'drag', 'still', 'sit', 'perch'].includes(clip) ? 0 : view.serial
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d', { alpha: true })!
    const load = (i: number) => getSheet(asset(id, sheets[i] + '.png'))
    const opts = { clothes, expression, eco }
    const track = compileTrack(timeline(id, clip, gaze, opts))
    const rest = compileTrack(timeline(id, 'idle', 0, opts))
    let generation = 0,
      raf = 0,
      timer: ReturnType<typeof setTimeout> | undefined
    let last = -1,
      start = performance.now()
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    report(false)
    const sample = () => sampleTrack(track, performance.now() - start, rest)
    const schedule = (wait: number) => {
      if (!Number.isFinite(wait) || document.hidden || preview) return
      if (wait > 20)
        timer = setTimeout(() => {
          raf = requestAnimationFrame(paint)
        }, wait - 10)
      else raf = requestAnimationFrame(paint)
    }
    async function paint() {
      const token = ++generation
      const { cel, wait } = sample()
      if (last === cel) return schedule(wait)
      try {
        const img = await load(Math.floor(cel / 12))
        if (token !== generation) return
        const current = sample()
        // Keep the previous drawing visible while decoding and skip stale poses.
        if (current.cel !== cel) {
          raf = requestAnimationFrame(paint)
          return
        }
        drawCel(ctx, img, id, cel)
        canvas.dataset.frame = String(cel)
        canvas.dataset.row = String(Math.floor(cel / 4))
        last = cel
        schedule(current.wait)
      } catch {
        if (token === generation) report(true)
      }
    }
    const stop = () => {
      generation++
      clearTimeout(timer)
      cancelAnimationFrame(raf)
    }
    function visibility() {
      stop()
      if (!document.hidden) void paint()
    }
    void paint()
    if (!preview && clip !== 'still') {
      // Decode only the current costume on idle time, prioritising interactions.
      const pending = eco ? [] : clothes === 'snow' ? [5, 7, 9] : [0, 6, 8, 4, 2, 1, 3]
      let idleHandle = 0
      const warm = () => {
        if (document.hidden || !pending.length) return
        void load(pending.shift()!).catch(() => {})
        if (pending.length) idleHandle = window.requestIdleCallback(warm)
      }
      if (pending.length) idleHandle = window.requestIdleCallback(warm)
      document.addEventListener('visibilitychange', visibility)
      return () => {
        stop()
        window.cancelIdleCallback(idleHandle)
        document.removeEventListener('visibilitychange', visibility)
      }
    }
    return stop
  }, [id, clip, sequence, gaze, asset, preview, clothes, expression, eco])

  return (
    <div
      className="pet-real-art portrait"
      data-preset={id}
      data-clip={clip}
      data-right={clip === 'walk' && (view.walking || 0) > 0}
    >
      <canvas
        ref={ref}
        width={preview ? 172 : 388}
        height={preview ? 172 : 388}
        aria-label={name}
        role="img"
      />
      {error && <span className="pet-art-error">请检查角色动作文件</span>}
    </div>
  )
}
