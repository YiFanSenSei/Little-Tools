import { useEffect, useRef, useState } from 'react'
import type { ArtView } from './PetArtwork'
import { clipFor, drawCel, sheets, timeline } from './portrait-motion.mjs'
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
    if (images.size > 7) images.delete(images.keys().next().value!)
    entry.catch(() => images.delete(src))
  }
  return entry
}

export function Portrait({ id, name, preview, view, asset }: Props) {
  const ref = useRef<HTMLCanvasElement>(null)
  const [error, report] = useState(false)
  const [reduced, reduce] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  const clip = preview || reduced ? 'still' : clipFor(id, view)
  const gaze = clip === 'idle' ? view.gaze || 0 : 0
  const sequence = clip === 'idle' || clip === 'sleep' || clip === 'walk' ? 0 : view.serial
  useEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const changed = () => reduce(media.matches)
    media.addEventListener('change', changed)
    return () => media.removeEventListener('change', changed)
  }, [])
  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d', { alpha: true })!
    const load = (i: number) => getSheet(asset(id, sheets[i] + '.png'))
    let cancelled = false, revision = 0, timer: ReturnType<typeof setTimeout> | undefined
    let track = timeline(id, clip, gaze), index = 0
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    report(false)
    async function paint() {
      const stamp = ++revision
      const [cel, ms] = track.frames[index]
      try {
        const img = await load(Math.floor(cel / 12))
        if (cancelled || stamp !== revision) return
        drawCel(ctx, img, id, cel)
        canvas.dataset.frame = String(cel)
        canvas.dataset.row = String(Math.floor(cel / 4))
        if (!ms || document.hidden) return
        timer = setTimeout(() => {
          if (++index === track.frames.length) {
            if (track.loop >= 0) index = track.loop
            else {
              track = timeline(id, 'idle')
              index = 0
            }
          }
          void paint()
        }, ms)
      } catch {
        if (!cancelled && stamp === revision) report(true)
      }
    }
    function visibility() {
      if (document.hidden) {
        revision++
        clearTimeout(timer)
      } else {
        clearTimeout(timer)
        void paint()
      }
    }
    void paint()
    if (!preview && clip !== 'still') {
      // Decode new poses off the pointer path. Do not preload every preset into the gallery.
      for (const n of [0, 1, 2, 3]) void load(n).catch(() => {})
      document.addEventListener('visibilitychange', visibility)
    }
    return () => {
      cancelled = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', visibility)
    }
  }, [id, clip, sequence, gaze, asset, preview])

  return (
    <div className="pet-real-art portrait" data-preset={id} data-clip={clip}
      data-right={clip === 'walk' && (view.walking || 0) > 0}>
      <canvas ref={ref} width={preview ? 172 : 388} height={preview ? 172 : 388} aria-label={name} role="img" />
      {error && <span className="pet-art-error">请检查角色动作文件</span>}
    </div>
  )
}
