import { screen, type BrowserWindow } from 'electron'
import { observeForeground } from './foreground'
import { planMove, fullScreen, type Habits } from './companion.mjs'
import { silencePins } from './capture-tools'

interface Context {
  pet: () => BrowserWindow | null
  options: () => Habits
  busy: () => boolean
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
  let tween: ReturnType<typeof setInterval> | null = null,
    timer: ReturnType<typeof setInterval> | null = null
  let last: Electron.Point | null = null
  function cancel() {
    if (tween) {
      clearInterval(tween)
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
    const now = Date.now(),
      opts = ctx.options(),
      cursor = screen.getCursorScreenPoint()
    const b = pet.getBounds(),
      area = screen.getDisplayMatching(b).workArea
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
    ctx.walking(target.x > b.x ? 1 : -1)
    tween = setInterval(() => {
      if (!awake || quiet || pet.isDestroyed() || !pet.isVisible() || ctx.busy()) {
        cancel()
        return
      }
      const step = Math.min(1, Math.max(0, (Date.now() - now) / duration)),
        scale = step * step * (3 - 2 * step)
      pet.setPosition(Math.round(b.x + (target.x - b.x) * scale), Math.round(b.y + (target.y - b.y) * scale))
      if (step === 1) {
        cancel()
        ctx.moved()
      }
    }, 32)
  }
  function update() {
    cancel()
    next = 0
    const opts = ctx.options()
    if (timer) clearInterval(timer)
    if (!opts.quiet) silence(false)
    observe(opts.quiet || opts.walk === 'perch')
    if (opts.walk !== 'stay' || opts.avoid) timer = setInterval(tick, 320)
  }
  return {
    update,
    stop() {
      awake = false
      if (timer) clearInterval(timer)
      cancel()
      observe(false)
    },
  }
}
