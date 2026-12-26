const clamp = n => Math.max(0, Math.min(100, Math.round(Number(n) || 0)))
export function createPetLife(saved = {}, now = Date.now()) {
  return {
    affection: clamp(saved.affection ?? 20),
    energy: clamp(saved.energy ?? 80),
    sleeping: saved.sleeping === true,
    lastAction: 0,
    until: 0,
    lastActive: now,
    serial: 0,
    action: 'idle',
    message: '单击摸摸我，双击打开助手',
  }
}
// A preview has no petting rewards, sound, cooldown or impact on a sleeping companion.
export function previewPet(life, portrait, motion, now = Date.now()) {
  life.until = 0
  life.serial++
  life.lastActive = now
  life.action = life.sleeping ? 'sleep' : motion && portrait ? 'signature' : 'idle'
  life.message = life.sleeping
    ? '我还在休息，醒来再找你玩。'
    : !motion
      ? '正在使用静态形象，可在下方开启角色动画。'
      : portrait
        ? '这是我的拿手动作，随时可以再看一次。'
        : '单击摸摸我，双击打开助手'
}
// A round is an invitation, never part of saved progress. Only its matching
// reply can earn affection. Serial numbers reject stale events from old UI.
// Derived from the same exposure lengths that drive the hand-drawn poses.
// A fixed invitation length avoids a disappearing last, half-length cue.
export const peekExposures = [145, 535, 630, 430, 555, 485]
const [raise, cover, look, coverAgain, lookAgain, lower] = peekExposures
const intro = raise + cover
export const peekCycle = cover + look + coverAgain + lookAgain + lower
export const peekWindows = [0, peekCycle].flatMap(offset => {
  const first = offset + intro,
    second = first + look + coverAgain
  return [
    [first, first + look],
    [second, second + lookAgain],
  ]
})
const rounds = {
  highfive: { duration: 5300, delay: 190, reply: 'clap', message: '来击掌！点一下发光的圆圈。' },
  peek: { duration: 5350, delay: 430, reply: 'found', message: '捉迷藏！等我探头，点亮起的星星。' },
  toss: { duration: 8500, delay: 600, reply: 'caught', message: '别让球落地，连续点中 5 次！' },
}
const finish = {
  clap: '啪！接得真准，再来一次？',
  found: '呀，被你找到啦！',
  caught: '连击 5 次！这颗星送给你。',
}
export function stopRound(life, message = '下次再一起玩吧。') {
  if (!life.until) return false
  life.until = 0
  life.serial++
  life.action = 'idle'
  life.message = message
  return true
}
export function reactPet(life, action, now = Date.now(), serial) {
  if (Object.hasOwn(finish, action) || action === 'miss') {
    const round = rounds[life.action]
    if (!life.until || !round || serial !== life.serial || life.sleeping || now >= life.until) return false
    if (action === 'miss')
      return stopRound(life, life.action === 'toss' ? '球落地啦，再挑战一次吧。' : undefined)
    if (round.reply !== action || now - life.lastAction < round.delay) return false
    if (action === 'found') {
      const t = now - life.lastAction
      // Include a small reaction/IPC grace period at either end of each peek.
      if (!peekWindows.some(([start, end]) => t >= start - 60 && t < end + 105)) return false
    }
    life.until = 0
    life.lastAction = life.lastActive = now
    life.serial++
    life.affection = clamp(life.affection + 2)
    life.action = action
    life.message = finish[action]
    return true
  }
  if (
    ![
      'pat',
      'feed',
      'play',
      'sleep',
      'wake',
      'land',
      'idle',
      'rub',
      'hug',
      'dance',
      'spin',
      'float',
      'leap',
      'twirl',
      'signature',
      'highfive',
      'peek',
      'heart',
      'toss',
      'skip',
    ].includes(action)
  )
    return false
  if (action === 'idle') {
    if (life.sleeping || life.until || now - life.lastActive < 25000) return false
    life.action = now - life.lastActive > 180000 ? 'doze' : 'stretch'
    life.serial++
    return true
  }
  // Moving a window is not a petting reward. Keep the last real interaction's
  // cooldown intact so the next click works immediately after repositioning.
  if (action === 'land') {
    if (life.sleeping) return false
    life.until = 0
    life.lastActive = now
    life.serial++
    life.action = 'land'
    life.message = '落地！这里就是我的新位置啦。'
    return true
  }
  if (now - life.lastAction < 700 && !(life.until && action === 'sleep')) return false
  life.until = 0
  life.lastAction = now
  life.lastActive = now
  life.serial++
  if (action === 'sleep') {
    life.sleeping = true
    life.action = 'sleep'
    life.message = '我眯一会儿，截图还会帮你收好。'
    return true
  }
  if (action === 'wake' || life.sleeping) {
    life.sleeping = false
    life.energy = clamp(life.energy + 20)
    life.action = 'wake'
    life.message = '醒啦！还想和你玩一会儿。'
    return true
  }
  if (Object.hasOwn(rounds, action)) {
    const round = rounds[action]
    life.action = action
    life.until = now + round.duration
    life.message = round.message
    return true
  }
  if (action === 'heart' || action === 'skip') {
    life.action = action
    life.affection = clamp(life.affection + 1)
    life.message = action === 'heart' ? '悄悄送你一颗心。' : '一二，一二，原地小跑！'
    return true
  }
  if (action === 'pat') {
    life.affection = clamp(life.affection + 1)
    life.action = 'pat'
    life.message = life.affection >= 60 ? '最喜欢和你待在一起啦！' : '摸摸头，今天也陪着你。'
  }
  if (action === 'feed') {
    life.energy = clamp(life.energy + 15)
    life.affection = clamp(life.affection + 2)
    life.action = 'feed'
    life.message = '啊呜！小鱼干真好吃～'
  }
  if (action === 'play') {
    if (life.energy < 10) {
      life.action = 'doze'
      life.message = '玩累啦，喂我一点小鱼干吧。'
    } else {
      life.energy = clamp(life.energy - 8)
      life.affection = clamp(life.affection + 2)
      life.action = 'play'
      life.message = '转个圈圈！你的截图我也会看好。'
    }
  }
  if (['rub', 'hug', 'dance', 'spin', 'float', 'leap', 'twirl'].includes(action)) {
    life.affection = clamp(life.affection + 2)
    life.action = action
    life.message = {
      rub: '呼噜呼噜，再摸一下！',
      hug: '抱抱，今天也辛苦啦。',
      dance: '跟着节奏摇一摇！',
      spin: '转个圈给你看！',
      float: '今天也要自由自在。',
      leap: '看我跳多高！',
      twirl: '给你一颗小星星。',
    }[action]
  }
  if (action === 'signature') {
    life.action = 'signature'
    life.message = '给你看看我的拿手动作！'
  }
  return true
}
export function petLifeSave(life) {
  return { affection: life.affection, energy: life.energy, sleeping: life.sleeping }
}
