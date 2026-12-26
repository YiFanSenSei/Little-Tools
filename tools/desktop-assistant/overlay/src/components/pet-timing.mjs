import { peekCycle } from '../../electron/pet-life.mjs'
// A timeline describes changes of drawing, not presentation frames. Timers
// only wake the player; elapsed time decides what belongs on screen.
export function compileTrack({ frames, loop }) {
  let duration = 0
  const ends = frames.map(([, ms]) => (duration += ms))
  const repeat = loop < 0 ? -1 : loop === 0 ? 0 : ends[loop - 1]
  return { frames, ends, duration, repeat }
}
export function sampleTrack(track, elapsed, rest) {
  const { duration, repeat, ends, frames } = track
  let time = Math.max(0, elapsed)
  if (time >= duration) {
    if (repeat >= 0 && duration > repeat) time = repeat + ((time - repeat) % (duration - repeat))
    else if (duration && rest) return sampleTrack(rest, time - duration)
    else return { cel: frames[frames.length - 1][0], wait: Infinity }
  }
  const i = ends.findIndex(end => end > time)
  return { cel: frames[i][0], wait: ends[i] - time }
}

// Bounded, phase-aligned rAF sampling on 30 through 240 Hz and non-integral
// display refresh rates. A dropped frame never creates an animation backlog.
export function presentationClock(rate) {
  const interval = 1000 / ([30, 60, 120, 240].includes(rate) ? rate : 240)
  let next
  return time => {
    if (next === undefined) next = time
    if (time < next - 0.65) return false
    next += Math.max(1, Math.floor((time - next + 0.65) / interval) + 1) * interval
    return true
  }
}
const tau = 2 * Math.PI
const sat = t => Math.min(1, Math.max(0, t))
const smooth = t => sat(t) ** 2 * (3 - 2 * sat(t))
const arc = t => 4 * sat(t) * (1 - sat(t))
const ease = (t, start, stop) => smooth((t - start) / (stop - start))
const wave = (t, ms) => Math.sin((t * tau) / ms)
const recoil = (t, freq = 300, loss = 250) => (t > 0 ? wave(t, freq) * Math.exp(-t / loss) : 0)
// All coordinates are percent of the actor's box about the standing foot
// or hanging point. No image interpolation between expressions.
export function bodyAt(clip, t, id, lean = 0) {
  const envelope = 1 - ease(t, 1750, 2110)
  let x = 0,
    y = 0,
    angle = 0
  switch (clip) {
    case 'walk': {
      const step = t / 300
      x = 0.35 * wave(t, 600)
      y = -1.37 * Math.sin(Math.PI * step) ** 2
      angle = 0.72 * wave(t, 600)
      break
    }
    case 'drag':
      angle = lean + 3.2 * recoil(t, 630, 1000) + 1.15 * wave(t, 1120)
      y = 0.5 * wave(t, 620)
      break
    case 'land':
      y = 4.3 * recoil(t, 330, 175)
      angle = -3.9 * recoil(t, 365, 195)
      break
    case 'skip':
      if (t < 1200) {
        y = -2.15 * Math.sin((t * Math.PI) / 300) ** 2 * (1 - ease(t, 900, 1200))
        angle = 1.5 * wave(t, 600) * (1 - ease(t, 900, 1200))
      }
      break
    case 'leap': {
      const local = t % 823
      const fly = arc((local - 121) / 402)
      if (t < 1646) {
        y = 1.15 * arc(local / 121) - 5.15 * fly + 2.35 * recoil(local - 523, 304, 125)
        angle = (t < 823 ? -1 : 1) * 2.25 * fly
      }
      break
    }
    case 'signature':
      if (id === 'gpt') y = -4.3 * ease(t, 156, 500) * (1 - ease(t, 1180, 1590))
      else angle = (id === 'claude' ? -1.45 : 1.9) * wave(t, 1130) * envelope
      break
    case 'float':
      y = -4.7 * arc(t / 1178)
      angle = 2.8 * wave(t, 1178) * arc(t / 1178)
      break
    case 'spin':
    case 'play':
    case 'twirl':
    case 'dance':
      if (t < 1450) {
        const strength = 1 - ease(t, 1100, 1450)
        const side = wave(t, 696)
        x = 1.68 * side * strength
        angle = (clip === 'dance' ? 4.2 : 2.5) * side * strength
        y = -3.3 * Math.sin((Math.PI * t) / 348) ** 2 * strength
      }
      break
    case 'peek':
      t = t % peekCycle
      angle =
        3.55 * ease(t, 520, 830) * (1 - ease(t, 1090, 1370)) -
        3.2 * ease(t, 1670, 2020) * (1 - ease(t, 2240, 2510))
      y =
        1.35 * ease(t, 60, 285) -
        1.55 * ease(t, 450, 720) +
        1.2 * ease(t, 1150, 1340) -
        1.15 * ease(t, 1660, 1930)
      break
    case 'highfive':
      angle = -1.65 * ease(t, 0, 265) + 0.87 * wave(t, 1650)
      y = -1.25 * ease(t, 0, 310) + 0.65 * wave(t, 1210)
      break
    case 'heart':
      y = 1.17 * arc(t / 240) - 2.15 * arc((t - 240) / 880)
      angle = 3.7 * ease(t, 160, 566) * (1 - ease(t, 810, 1360))
      break
    case 'found':
    case 'clap':
    case 'caught':
    case 'happy':
      y = -4.45 * arc((t - 40) / 386) + 3.65 * recoil(t - 426, 280, 168)
      angle = (clip === 'clap' ? 1 : -1) * (4 * arc(t / 420) - 6 * recoil(t - 420))
      break
    case 'toss':
      angle = -2.4 * wave(t, 1650)
      y = -1.6 * Math.sin((t * Math.PI) / 825) ** 2
      break
    case 'pat':
    case 'rub':
    case 'hug':
      angle = (clip === 'rub' ? 4.3 : 3.4) * wave(t, clip === 'rub' ? 540 : 1100) * (1 - ease(t, 690, 1280))
      y = 1.45 * arc(t / 375) - 1.19 * arc((t - 375) / 710)
      break
    case 'feed':
      y = 1.23 * wave(t, 316) * arc(t / 1190)
      angle = 1.78 * wave(t, 632) * arc(t / 1264)
      break
    case 'greet':
    case 'wave':
    case 'wake':
    case 'stretch':
    case 'doze':
      angle = 2.35 * wave(t, 1280) * arc(t / 1280)
      y = -1.87 * arc(t / 1280)
      break
    default:
      return null
  }
  return [x, y, angle]
}

// A short rally lives entirely in the renderer. Position is analytic so
// repeated contacts start at exactly the visible ball, even after a late frame.
export function serveBall(t = 0, x = 50, y = 58, hits = 0) {
  const dx = x < 50 ? 79 - x : 21 - x
  const duration = Math.max(1020, 1760 - 115 * hits)
  return { t, x, y, dx, duration, hits }
}
export function ballAt(ball, now) {
  const p = sat((now - ball.t) / ball.duration)
  const ground = 83
  const top = 15
  // Constant downward acceleration, with a short arc if hit near the apex.
  const v0 = Math.sqrt(Math.max(0, ball.y - top))
  const g = v0 + Math.sqrt(ground - top)
  return {
    x: ball.x + ball.dx * p,
    y: top + (v0 - g * p) ** 2,
    rotation: 360 * p * Math.sign(ball.dx),
    ended: p >= 1,
  }
}
