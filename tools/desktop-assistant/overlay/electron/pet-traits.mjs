const traits = {
  gpt: {
    period: 51,
    welcome: ['慢慢来，我守着这里。', '累了的话，先靠一会儿。'],
    feed: '收到小饼干了，给你留一半。',
    actions: ['stretch', 'signature', 'wave'],
  },
  claude: {
    period: 39,
    welcome: ['陪你把这一页读完。', '今天也给自己留一点空白吧。'],
    feed: '谢谢。来，茶也刚好泡好了。',
    actions: ['signature', 'wave', 'stretch'],
  },
  gemini: {
    period: 27,
    welcome: ['喵！猜猜我藏了几颗星？', '再摸一下，耳朵就要动啦！'],
    feed: '咔嚓！星星能量补满啦！',
    actions: ['play', 'wave', 'signature', 'dance', 'leap'],
  },
}
export const roleKeys = Object.keys(traits)
export const companionRole = (a, b) => (roleKeys.includes(b) && a !== b ? b : '')
export function periodSeconds(id) {
  return traits[id]?.period || 30
}
export function restAction(id, original, serial) {
  if (!Object.hasOwn(traits, id) || !original || original === 'doze') return original
  const list = traits[id].actions
  return list[serial % list.length]
}
export function lineFor(id, action, serial, fallback) {
  if (!Object.hasOwn(traits, id)) return fallback
  const row = traits[id]
  if (action === 'feed') return row.feed
  if (action === 'pat' || action === 'hug' || action === 'rub')
    return row.welcome[serial % row.welcome.length]
  return fallback
}
export function workResponse(id, event) {
  const entries = {
    done: ['gpt', '转换完成，副本已经收好。'],
    report: ['claude', '拾星周报已到，我替你翻到第一页。'],
    star: ['gemini', '收藏好啦，再添一颗星！'],
    focus: ['', '专注完成，记得活动一下。'],
  }
  if (!Object.hasOwn(entries, event)) return null
  const [role, message] = entries[event]
  return { action: role === id && !!role ? 'signature' : event === 'focus' ? 'stretch' : 'greet', message }
}
export function restingPose(mode, box, area, frame) {
  if ((mode !== 'dock' && mode !== 'perch') || !box) return ''
  const gap = box.y + box.height
  if (
    mode === 'perch' &&
    frame &&
    Math.abs(gap - frame.y - 9) <= 4 &&
    box.x + box.width >= frame.x &&
    box.x <= frame.x + frame.width
  )
    return 'perch'
  return Math.abs(gap - area.y - area.height) < 5 ? 'sit' : ''
}
export function costume(choice, festive, now = new Date()) {
  if (
    choice === 'snow' ||
    (choice === 'auto' &&
      festive &&
      ((now.getMonth() === 11 && now.getDate() >= 20) || (now.getMonth() === 0 && now.getDate() <= 7)))
  )
    return 'snow'
  return 'base'
}
export function buddySpot(box, area, side = 1) {
  const width = Math.min(Math.round(box.width * 0.86), area.width, area.height)
  const left = box.x - width - 6,
    right = box.x + box.width + 6
  let x = side > 0 ? right : left
  if (x < area.x || x + width > area.x + area.width) x = side > 0 ? left : right
  const y = Math.max(area.y, Math.min(area.y + area.height - width, box.y + box.height - width))
  return { x: Math.max(area.x, Math.min(area.x + area.width - width, x)), y, width, height: width }
}
