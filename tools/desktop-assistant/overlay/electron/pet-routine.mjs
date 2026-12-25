const presets = { drink:45, stretch:60, focus:25 }
const prompts = { drink:'喝口水吧，我在这里等你。', stretch:'站起来走走，放松一下肩颈。', focus:'专注时间到，休息一下吧！' }

export function normalizeRoutine(value={}) {
  const result = {}
  for(const [key, fallback] of Object.entries(presets)){
    const minutes = value?.[key]
    result[key] = minutes === true ? fallback : Number.isInteger(minutes) && minutes >= 1 && minutes <= 240 ? minutes : 0
  }
  return result
}

export function createRoutine(initial={}, now=Date.now()) {
  const due = {}, settings = normalizeRoutine()
  function set(next, time = Date.now()) {
    const safe = normalizeRoutine(next)
    for (const key of Object.keys(settings)) {
      if (settings[key] === safe[key]) continue
      settings[key] = safe[key]
      due[key] = safe[key] ? time + safe[key] * 60000 : 0
    }
  }
  set(initial,now)
  return {
    set,
    snapshot() { return { ...settings, focusUntil:due.focus || 0 } },
    tick(time=Date.now()) {
      const messages=[]
      for (const key of ['focus','drink','stretch']) {
        if (!due[key] || due[key] > time) continue
        messages.push(prompts[key])
        if(key==='focus') settings.focus=0
        due[key] = settings[key] ? time + settings[key] * 60000 : 0
      }
      return messages.length > 1 ? '休息一下，喝水、活动肩颈吧。' : messages[0] || ''
    }
  }
}

export function timeOfDay(date=new Date()) {
  const h=date.getHours()
  return h<6 || h>=23 ? 'night' : h<10 ? 'morning' : h<18 ? 'day' : 'evening'
}
export function decoration(date=new Date()) {
  const m=date.getMonth()+1, d=date.getDate()
  if(m===12 && d>=24 && d<=26) return '🎄'
  if((m===12 && d===31)||(m===1 && d<=3))return '🎉'
  if(m===10 && d===31)return '🎃'
  if(m===2 && d===14)return '♡'
  return ''
}
export function chooseIdle(life, now=Date.now(), random=Math.random) {
  if (life.sleeping || now-life.lastActive<25000) return ''
  const period=timeOfDay(new Date(now))
  if (now-life.lastActive > (period==='night'?60000:180000)) return 'doze'
  const choices=period==='morning'?['wake','stretch','wave']:period==='night'?['stretch','doze']:['wave','stretch','play','stretch']
  return choices[Math.floor(random()*choices.length)]
}
