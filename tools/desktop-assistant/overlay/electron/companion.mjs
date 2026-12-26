const defaults = {
  walk: 'stay',
  frameRate: 240,
  avoid: false,
  quiet: false,
  advice: true,
  outfit: 'none',
  clothes:'base',
  expression:'auto',
  buddy:'',
  powerSave:true,
  wheel:true,
  searchKey:false,
  wheelKey:false,
  model: '',
  linked: false,
}
export const outfits = ['none', 'flower', 'cap', 'bow', 'crown']
export const tools = {
  toolbox: '工具箱',
  'github-radar': '拾星',
  'file-organizer': '文件整理',
  'image-studio': '图片处理',
  'quick-launch': '快捷启动',
  'pdf-kit': 'PDF 工具',
  'lan-drop': '局域网传输',
  inspiration: '灵感收藏',
  'system-widget': '系统组件',
}
export function habits(input) {
  const result = { ...defaults }
  if (!input || typeof input !== 'object') return result
  for (const key of ['quiet', 'avoid', 'advice', 'linked']) result[key] = input[key] === true
  if (input.advice === undefined) result.advice = true
  if (['stay', 'roam', 'dock', 'perch'].includes(input.walk)) result.walk = input.walk
  if ([30, 60, 120, 240].includes(input.frameRate)) result.frameRate = input.frameRate
  if (outfits.includes(input.outfit)) result.outfit = input.outfit
  if(['auto','base','snow'].includes(input.clothes))result.clothes=input.clothes
  if(['auto','smile','wink','calm'].includes(input.expression))result.expression=input.expression
  if(['gpt','gemini','claude'].includes(input.buddy))result.buddy=input.buddy
  for(const key of ['powerSave','wheel','wheelKey','searchKey'])if(typeof input[key]==='boolean')result[key]=input[key]
  if (
    typeof input.model === 'string' &&
    /^[a-z0-9][\w/.:~-]{0,95}$/i.test(input.model) &&
    !/(?:cloud|remote)/i.test(input.model)
  )
    result.model = input.model
  return result
}
export function growth(saved, life, gesture = '', now = new Date()) {
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].join('-')
  const points = Math.max(0, Math.min(9999, Math.trunc(Number(saved?.points) || 0)))
  const prior = saved?.day === day ? Math.max(0, Math.trunc(Number(saved?.today) || 0)) : 0
  const gain = Math.max(
    0,
    Math.min(
      12 - prior,
      ['hug', 'rub', 'dance', 'play', 'clap', 'found', 'caught'].includes(gesture)
        ? 2
        : ['feed', 'pat', 'wake', 'heart', 'skip'].includes(gesture)
          ? 1
          : 0
    )
  )
  const xp = Math.min(points + gain, 9999)
  const level = xp >= 45 ? 5 : xp >= 24 ? 4 : xp >= 12 ? 3 : xp >= 4 ? 2 : 1
  const mood = life.sleeping
    ? '熟睡'
    : life.energy < 15
      ? '犯困'
      : life.affection >= 80
        ? '幸福'
        : life.energy >= 75
          ? '活力满满'
          : life.affection >= 35
            ? '开心'
            : '悠闲'
  return { day, points: xp, today: prior + gain, level, mood, next: [0, 4, 12, 24, 45, 0][level] }
}
export function planMove({ mode, avoid, cursor, area, pet, foreground, random = Math.random }) {
  const width = pet.width,
    height = pet.height
  const clamp = (value, min, max) => Math.round(Math.min(Math.max(min, max), Math.max(min, value)))
  const right = area.x + area.width - width,
    bottom = area.y + area.height - height
  const inside =
    cursor.x >= pet.x && cursor.y >= pet.y && cursor.x < pet.x + width && cursor.y < pet.y + height
  if (inside) return null
  let x = pet.x,
    y = pet.y
  if (
    avoid &&
    Math.abs(cursor.x - x - width / 2) < width * 0.5 + 38 &&
    Math.abs(cursor.y - y - height / 2) < height * 0.5 + 38
  ) {
    const direction = cursor.x + width * 1.8 < right ? 1 : -1
    x = cursor.x + (direction === 1 ? width * 0.7 : -width * 1.7)
    if (Math.abs(clamp(x, area.x, right) - pet.x) < width * 0.5)
      y = pet.y > area.y + height * 1.2 ? pet.y - height : pet.y + height
  } else if (
    mode === 'perch' &&
    foreground &&
    foreground.y >= area.y + height - 10 &&
    foreground.x + foreground.width > area.x + width &&
    foreground.x < right
  ) {
    x = Math.min(right, foreground.x + foreground.width - width - 20)
    y = foreground.y - height + 9
  } else if (mode === 'dock' || mode === 'perch') {
    y = bottom
  } else if (mode === 'roam') {
    x += (random() < 0.5 ? -1 : 1) * (65 + random() * 140)
    y += random() * 110 - 55
  } else return null
  const target = { x: clamp(x, area.x, right), y: clamp(y, area.y, bottom) }
  if (Math.abs(target.x - pet.x) + Math.abs(target.y - pet.y) < 3) return null
  if (
    Math.abs(cursor.x - target.x - width / 2) < width / 2 + 12 &&
    Math.abs(cursor.y - target.y - height / 2) < height / 2 + 12
  )
    return null
  return target
}
export function fullScreen(frame, display) {
  return (
    !!frame &&
    frame.x <= display.x + 2 &&
    frame.y <= display.y + 2 &&
    frame.x + frame.width >= display.x + display.width - 2 &&
    frame.y + frame.height >= display.y + display.height - 2
  )
}
export function traceHead(path, dx, dy) {
  if (!path.head || Math.abs(dy) > 22 || Math.abs(dx) > 55) {
    path.head = false
    return false
  }
  const direction = Math.sign(dx - path.last)
  if (Math.abs(dx - path.last) > 7) {
    if (path.direction && direction !== path.direction) path.turns++
    path.direction = direction
    path.last = dx
  }
  return path.turns >= 3
}
export async function reply(input, model, send = globalThis.fetch) {
  const content = String(input ?? '')
    .trim()
    .slice(0, 500)
  if (!habits({ model }).model || !content) throw Error('请输入内置指令，或在宠物设置中指定本机离线模型。')
  try {
    const response = await send('http://127.0.0.1:11434/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({
        model,
        stream: false,
        options: { num_predict: 250 },
        messages: [
          { role: 'system', content: '你是桌面助手。请用简短中文回答。你看不到用户屏幕，也无法执行命令。' },
          { role: 'user', content },
        ],
      }),
    })
    if (!response.ok) throw Error()
    const data = await response.json()
    const message = String(data?.message?.content ?? '')
      .trim()
      .slice(0, 1200)
    if (!message) throw Error()
    return message
  } catch {
    throw Error('未收到本机 Ollama 回答，请检查 11434 端口和已安装的本地模型名称。')
  }
}
