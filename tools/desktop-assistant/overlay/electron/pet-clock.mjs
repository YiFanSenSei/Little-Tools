// Match the monitor without raising the global Windows timer resolution.
export function refreshRate(preference, displayHz) {
  const limit = [30, 60, 120, 240].includes(preference) ? preference : 240
  return Math.min(limit, Number.isFinite(displayHz) && displayHz > 1 ? displayHz : 60)
}

// Absolute deadlines avoid accumulating rounding and window-move latency.
// A busy desktop skips missed ticks instead of queuing multiple setPosition calls.
export function frameLoop(
  rate,
  step,
  timer = { now: () => performance.now(), set: setTimeout, clear: clearTimeout }
) {
  const start = timer.now()
  const period = 1000 / rate
  let stopped = false,
    frame = 1,
    handle
  function schedule() {
    const elapsed = timer.now() - start
    frame = Math.max(frame, Math.floor(elapsed / period) + 1)
    handle = timer.set(tick, Math.max(1, Math.round(frame * period - elapsed)))
  }
  function tick() {
    if (stopped) return
    const elapsed = timer.now() - start
    if (elapsed + 0.8 < period * frame) return schedule()
    // Avoid a follow-up less than half a frame after a late wakeup.
    frame = Math.max(frame, Math.round(elapsed / period)) + 1
    step(elapsed)
    if (!stopped) schedule()
  }
  schedule()
  return () => {
    stopped = true
    timer.clear(handle)
  }
}

// Both windows have integer coordinates. Keep the entire tween in floating
// point until the last step and ignore subpixel-only moves.
export function route(start, end, duration, lift = 0) {
  let x = start.x,
    y = start.y
  return (elapsed, move) => {
    const t = Math.max(0, Math.min(1, elapsed / duration))
    const p = t * t * (3 - 2 * t)
    const nx = Math.round(start.x + (end.x - start.x) * p)
    const ny = Math.round(start.y + (end.y - start.y) * p - 4 * t * (1 - t) * Math.max(0, lift))
    if (nx !== x || ny !== y) {
      x = nx
      y = ny
      move(x, y)
    }
    return t === 1
  }
}
