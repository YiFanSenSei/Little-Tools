// Durations are in milliseconds. The first twelve cells are the expression sheet.
// Frame coordinates are measured once per drawing so a long tail never moves the feet.
import { anchors } from './portrait-anchors.mjs'

export const sheets = ['idle', 'dance', 'rest', 'special']
export const frameRect = (id, key) => anchors[id]?.[key]
export function drawCel(ctx, image, id, frame) {
  const [x, y, width, height, cx, bottom] = frameRect(id, frame)
  const { canvas } = ctx
  const scale = canvas.height / 386
  const left = Math.round(canvas.width / 2 - scale * cx)
  const top = Math.round(canvas.height * 0.956 - scale * bottom)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(image, x, y, width, height, left, top, Math.round(width * scale), Math.round(height * scale))
}
export const gestureNames = { gpt: '展翼', claude: '翻书', gemini: '捧星' }
const blink = [[2, 58], [3, 72], [2, 50]]
const turn = [[16, 100], [17, 90], [18, 116], [19, 96]]
const stretch = [[29, 140], [30, 420], [31, 200], [1, 160]]
const dance = [[12, 108], [13, 175], [14, 114], [15, 178], [14, 118]]
const jump = [[12, 124], [20, 130], [21, 162], [20, 92], [22, 172], [1, 143]]
const snack = [[32, 192], [33, 148], [34, 156], [33, 112], [34, 172], [35, 400], [1, 132]]
const acts = {
  pat: [[4, 106], [7, 116], [5, 196], [6, 183], [5, 260], [38, 282], [1, 146]],
  rub: [[4, 90], [38, 133], [5, 180], [6, 138], [5, 125], [6, 150], [5, 245], [7, 186], [1, 96]],
  hug: [[8, 150], [9, 260], [8, 96], [10, 283], [11, 318], [10, 320], [38, 220], [1, 94]],
  dance: [...dance, ...dance, ...turn, [23, 269], [1, 120]],
  drag: [[20, 210], [21, 184], [20, 125], [21, 221]],
  land: [[22, 210], [12, 130], [39, 330], [7, 294], [1, 132]],
  feed: snack,
  play: [[4, 145], ...turn, [14, 140], ...turn, [7, 244], [1, 144]],
  sleep: [[24, 370], [25, 424], [26, 440]],
  resting: [[26, 1450], [27, 1430]],
  wake: [[28, 300], [29, 202], ...stretch],
  doze: [[2, 215], [24, 400], [25, 730], [24, 220], ...blink],
  wave: [[1, 180], [23, 187], [31, 200], [23, 176], [31, 254], [1, 136]],
  stretch: [[24, 288], ...stretch, [7, 260]],
  walk: [[40, 118], [41, 109], [42, 118], [43, 109]],
  happy: [[1, 120], [12, 102], [14, 186], [23, 240], [7, 210], [1, 142]],
  spin: [[12, 105], ...turn, [14, 114], ...turn, [7, 183]],
  float: [[8, 130], [9, 190], [14, 218], [9, 292], [8, 158], [1, 190]],
  leap: [...jump, ...jump],
  twirl: [[12, 108], [13, 149], ...turn, [14, 148], [15, 207], [7, 200]],
  idle: [[0, 2010], ...blink, [0, 1150], [1, 550], [0, 2120], ...blink, [0, 192], ...blink, [0, 1150]],
}
const signature = {
  gpt: [[44, 245], [45, 182], [46, 179], [47, 240], [45, 123], [46, 150], [47, 265], [45, 160], [44, 210]],
  claude: [[44, 232], [45, 200], [46, 440], [45, 165], [46, 287], [47, 462], [44, 197]],
  gemini: [[44, 222], [45, 211], [46, 283], [45, 136], [46, 239], [47, 455], [44, 166]],
}
export function clipFor(id, view = {}) {
  if (view.motion === false) return 'still'
  if (view.held) return 'drag'
  if (view.sleeping) return 'sleep'
  if (view.walking) return 'walk'
  if (view.action === 'signature' && Object.hasOwn(signature, id)) return 'signature'
  if (view.action && view.action !== 'idle' && Object.hasOwn(acts, view.action)) return view.action
  if (view.phase === 'happy') return 'happy'
  return 'idle'
}
export function timeline(id, clip, gaze = 0) {
  if (clip === 'still') return { frames: [[0, 0]], loop: -1 }
  let frames = clip === 'signature' ? signature[id] : acts[clip]
  if (!Array.isArray(frames)) frames = acts.idle
  if (clip === 'idle' && gaze) frames = [[gaze < 0 ? 36 : 37, 2300], ...blink]
  if (clip === 'sleep') return { frames: [...frames, ...acts.resting], loop: frames.length }
  return { frames, loop: ['idle', 'walk', 'drag', 'resting'].includes(clip) ? 0 : -1 }
}
