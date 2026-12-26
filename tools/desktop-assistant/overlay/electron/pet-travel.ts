import { screen, type BrowserWindow } from 'electron'
import { refreshRate, route } from './pet-clock.mjs'
import { atPosition } from './pet-geometry.mjs'
import { windowMotion } from './window-motion'
import { observeForeground } from './foreground'
import { planMove, fullScreen, type Habits } from './companion.mjs'
import { restingPose } from './pet-traits.mjs'
import { silencePins } from './capture-tools'

interface Context {
  pet: () => BrowserWindow | null
  bounds: (win: BrowserWindow) => Electron.Rectangle
  options: () => Habits
  busy: () => boolean
  still: () => boolean
  pose: (mode: string) => void
  muted: (enabled: boolean) => void
  moved: () => void
  walking: (direction: number) => void
}
export function travel(ctx: Context) {
  let frame: Electron.Rectangle | null = null,
    quiet = false,
    awake = true,
    next = 0,
    settled = 0
  let tween: (() => void) | null = null,
    timer: ReturnType<typeof setInterval> | null = null
  let last: Electron.Point | null = null
  function cancel() {
    if (tween) {
      tween()
      ctx.walking(0)
    }
    tween = null
  }
  function silence(enabled: boolean) {
    if (enabled === quiet) return
    quiet = enabled
    cancel()
    silencePins(quiet)
    ctx.muted(quiet)
  }
  const observe = observeForeground(value => {
    frame = value
    if (awake)
      silence(
        !!value && ctx.options().quiet && screen.getAllDisplays().some(d => fullScreen(value, d.bounds))
      )
  })
  function tick() {
    const pet = ctx.pet()
    if (quiet || !pet || pet.isDestroyed() || !pet.isVisible() || ctx.busy() || tween) return
    if (ctx.still()) return
    const now = Date.now(),
      opts = ctx.options(),
      cursor = screen.getCursorScreenPoint()
    const b = ctx.bounds(pet),
      monitor = screen.getDisplayMatching(b),
      area = monitor.workArea
    ctx.pose(restingPose(opts.walk, b, area, frame))
    const moving = last && Math.hypot(cursor.x - last.x, cursor.y - last.y) > 4
    last = cursor
    const mode = now >= next ? opts.walk : 'stay'
    if (now >= next) next = now + (mode === 'roam' ? 17000 : 1200)
    if (mode === 'stay' && (!opts.avoid || !moving || now < settled)) return
    const target = planMove({
      mode,
      avoid: !!moving && opts.avoid && now >= settled,
      cursor,
      area,
      pet: b,
      foreground: frame,
    })
    if (!target) return
    settled = now + 4000
    const duration = Math.min(1300, Math.max(280, Math.hypot(target.x - b.x, target.y - b.y) * 4))
    ctx.pose('')
    ctx.walking(target.x > b.x ? 1 : -1)
    const move = route(b, target, duration)
    tween = windowMotion(pet, refreshRate(opts.frameRate, monitor.displayFrequency), elapsed => {
      if (!awake || quiet || pet.isDestroyed() || !pet.isVisible() || ctx.busy() || ctx.still()) {
        cancel()
        return
      }
      if (move(elapsed, (x, y) => pet.setBounds(atPosition({ x, y }, b)))) {
        cancel()
        ctx.pose(restingPose(opts.walk, ctx.bounds(pet), area, frame))
        ctx.moved()
      }
    })
  }
  function update() {
    cancel()
    next = 0
    const opts = ctx.options()
    if (timer) clearInterval(timer)
    ctx.pose('')
    if (!opts.quiet) silence(false)
    observe(opts.quiet || opts.walk === 'perch')
    if (opts.walk !== 'stay' || opts.avoid) timer = setInterval(tick, 320)
  }
  return {
    cancel,
    update,
    stop() {
      awake = false
      if (timer) clearInterval(timer)
      cancel()
      observe(false)
    },
  }
}
