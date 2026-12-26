import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { bodyAt, presentationClock } from './pet-timing.mjs'

export function useReducedMotion() {
  const [reduced, set] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  useLayoutEffect(() => {
    const media = window.matchMedia('(prefers-reduced-motion: reduce)')
    const change = () => set(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  return reduced
}

type Props = {
  id?: string | null
  action?: string
  enabled?: boolean
  serial?: number
  rate?: number
  children: ReactNode
}

// Only the composited carrier moves on display ticks. There is no per-frame
// state update, IPC, canvas readback, DOM geometry measurement or image blend.
export function PetMotion({ id, action = 'idle', enabled, serial, rate, children }: Props) {
  const element = useRef<HTMLDivElement>(null)
  const last = useRef([0, 0, 0])
  const reduced = useReducedMotion()
  const live = enabled && !reduced
  const hanging = action === 'drag'
  const key = action === 'walk' || hanging || action === 'idle' || action === 'sleep' ? 0 : serial
  useLayoutEffect(() => {
    const layer = element.current!
    const reset = () => {
      last.current = [0, 0, 0]
      layer.style.removeProperty('transform')
      layer.style.removeProperty('will-change')
    }
    if (!live) {
      reset()
      return
    }
    const previous = last.current
    const neutral = !bodyAt(action, 0, id || '')
    if (neutral && previous.every(v => Math.abs(v) < 0.015)) {
      reset()
      return
    }
    const loop = ['walk', 'drag', 'peek', 'highfive', 'toss'].includes(action)
    const paint = presentationClock(rate)
    let ticket = 0,
      start = performance.now(),
      lastTime = start,
      tilt = 0
    const parent = layer.closest('.whale-hit') as HTMLElement | null
    const draw = (now: number) => {
      const t = Math.max(0, now - start)
      if (document.hidden || (neutral && t > 150) || (!loop && t > 2130)) {
        reset()
        return
      }
      if (paint(now)) {
        if (hanging) {
          const lean = parseFloat(parent?.style.getPropertyValue('--drag-lean') || '0')
          tilt += (lean - tilt) * (1 - Math.exp(-Math.max(0, now - lastTime) / 75))
        }
        lastTime = now
        const values = bodyAt(action, t, id || '', tilt) || [0, 0, 0]
        const blend = (1 - Math.min(1, t / 150)) ** 3
        const x = values[0] + previous[0] * blend,
          y = values[1] + previous[1] * blend,
          a = values[2] + previous[2] * blend
        last.current = [x, y, a]
        layer.style.transform = `translate3d(${x.toFixed(3)}%,${y.toFixed(3)}%,0) rotate(${a.toFixed(3)}deg)`
      }
      ticket = requestAnimationFrame(draw)
    }
    const visibility = () => {
      cancelAnimationFrame(ticket)
      if (document.hidden) {
        reset()
        return
      }
      if (!loop && performance.now() - start > 2130) {
        reset()
        return
      }
      layer.style.willChange = 'transform'
      ticket = requestAnimationFrame(draw)
    }
    document.addEventListener('visibilitychange', visibility)
    visibility()
    return () => {
      document.removeEventListener('visibilitychange', visibility)
      cancelAnimationFrame(ticket)
    }
  }, [action, id, key, live, rate, hanging])
  return (
    <div className="pet-kinetic" data-motion={live ? action : 'still'} ref={element}>
      {children}
    </div>
  )
}
