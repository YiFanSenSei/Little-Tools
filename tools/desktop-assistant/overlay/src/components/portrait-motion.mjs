// Durations are in milliseconds. The first twelve cells are the expression sheet.
// Frame coordinates are measured once per drawing so a long tail never moves the feet.
import { peekExposures } from '../../electron/pet-life.mjs'
import { anchors } from './portrait-anchors.mjs'

export const sheets = ['idle', 'dance', 'rest', 'special','desk','snow','play','winter-play','stride','winter-stride']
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
// Deliberate holds between gestures keep the contact readable on a small pet.
// Offsets 0..11 are identical for the regular and winter interaction sheets.
const gestures = {
  highfive: [[0, 84], [1, 105], [2, 1040]],
  clap: [[3, 230], [2, 95], [3, 260], [2, 125], [1, 110], [0, 105]],
  heart: [[4, 114], [5, 116], [6, 216], [7, 425], [6, 238], [5, 114], [4, 118]],
  peek: [8,9,10,9,10,9].map((frame,i)=>[frame,peekExposures[i]]),
  found: [[10, 55], [8, 96], [11, 315], [8, 146], [11, 412], [8, 180]],
  toss: [[0, 132], [1, 122], [2, 181], [1, 156], [0, 265], [8, 390], [0, 330]],
  caught: [[8, 114], [11, 294], [8, 130], [4, 112], [5, 105], [6, 181], [7, 458], [6, 127], [4, 168]],
}
const stride = start => Array.from({length:12},(_,i)=>[start+i,50])
const acts = {
  pat: [[4, 106], [7, 116], [5, 196], [6, 183], [5, 260], [38, 282], [1, 146]],
  rub: [[4, 90], [38, 133], [5, 180], [6, 138], [5, 125], [6, 150], [5, 245], [7, 186], [1, 96]],
  hug: [[8, 150], [9, 260], [8, 96], [10, 283], [11, 318], [10, 320], [38, 220], [1, 94]],
  dance: [...dance, ...dance, ...turn, [23, 269], [1, 120]],
  drag: [[54, 176], [55, 192], [54, 150], [55, 215]],
  perch: [[52,2390],[53,230],[52,1860],[53,970]],
  sit: [[48,780],[49,326],[48,380],[50,670],[48,445],[51,170],[48,870]],
  greet: [[1,160],[59,350],[23,245],[59,410],[7,200]],
  land: [[56, 235], [57, 376], [58, 448], [39, 219], [7, 225], [1, 132]],
  feed: snack,
  play: [[4, 145], ...turn, [14, 140], ...turn, [7, 244], [1, 144]],
  sleep: [[24, 370], [25, 424], [26, 440]],
  resting: [[26, 1450], [27, 1430]],
  wake: [[28, 300], [29, 202], ...stretch],
  doze: [[2, 215], [24, 400], [25, 730], [24, 220], ...blink],
  wave: [[1, 180], [23, 187], [31, 200], [23, 176], [31, 254], [1, 136]],
  stretch: [[24, 288], ...stretch, [7, 260]],
  walk: stride(96),
  skip: [[40, 64], [41, 68], [42, 64], [43, 68], ...stride(96), [14, 98], [23, 178], [7, 212]],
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
  if (view.action && Object.hasOwn(gestures, view.action)) return view.action
  if (view.action === 'signature' && Object.hasOwn(signature, id)) return 'signature'
  if (view.action && view.action !== 'idle' && Object.hasOwn(acts, view.action)) return view.action
  if (view.phase === 'happy') return 'happy'
  if(view.pose==='sit'||view.pose==='perch')return view.pose
  return 'idle'
}
const winter={
  idle:[[60,2080],[61,340],[62,90],[63,160],[62,80],[60,1850],[61,380]],
  walk:stride(108),
  skip:[...stride(108), ...stride(108), [64,215],[60,126]],
  drag:[[67,215],[65,236],[67,223],[64,215]],
  land:[[65,230],[61,360],[64,260],[60,210]],
  sleep:[[66,1600],[66,1800]],
  sit:[[66,3060],[63,120],[66,1750]],
  perch:[[66,3060],[63,120],[66,1750]],
  signature:[[60,152],[70,319],[71,428],[70,231],[71,505],[64,203]],
  greet:[[68,164],[69,278],[64,360],[69,330],[60,183]],
  pat:[[61,178],[65,292],[64,280],[65,370],[61,236]],
  play:[[68,174],[67,206],[69,175],[67,142],[64,318],[61,238]],
}
function expression(snow,face){
  const frames=snow?{smile:61,wink:64,calm:63}:{smile:7,wink:5,calm:3}
  return Object.hasOwn(frames,face)?frames[face]:(snow?60:0)
}
export function timeline(id, clip, gaze = 0, options={}) {
  const snow=options.clothes==='snow'
  const face=expression(snow,options.expression)
  if(clip==='still'||options.eco&&['idle','sleep','sit','perch'].includes(clip)){
    const cel=clip==='sleep'?(snow?66:26):clip==='sit'?(snow?66:48):clip==='perch'?(snow?66:52):face
    return {frames:[[cel,0]],loop:-1}
  }
  if(clip==='idle'&&!gaze&&face!==(snow?60:0))
    return {frames:[[face,2620],[snow?62:2,100],[snow?63:3,145],[face,1700]],loop:0}
  if (Object.hasOwn(gestures,clip)) {
    const offset=snow?84:72
    const frames=gestures[clip].map(([cel,ms])=>[cel+offset,ms])
    const loop=clip==='highfive'?2:clip==='peek'?1:clip==='toss'?0:-1
    return {frames,loop}
  }
  if(snow){
    const rows=winter[clip]||(clip==='idle'||clip==='resting'?winter.idle:
      ['pat','rub','feed','hug','doze','stretch'].includes(clip)?winter.pat:winter.play)
    return {frames:rows,loop:['idle','walk','drag','sleep','perch','sit'].includes(clip)?0:-1}
  }
  let frames = clip === 'signature' ? signature[id] : acts[clip]
  if (!Array.isArray(frames)) frames = acts.idle
  if (clip === 'idle' && gaze) frames = [[gaze < 0 ? 36 : 37, 2300], ...blink]
  if (clip === 'sleep') return { frames: [...frames, ...acts.resting], loop: frames.length }
  return { frames, loop: ['idle', 'walk', 'drag', 'resting','perch','sit'].includes(clip) ? 0 : -1 }
}
