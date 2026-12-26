// Store deadlines instead of counting ticks. A completed phase waits for the user's next action.
export function localDay(now) {
  const d = new Date(now)
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, '0'),
    String(d.getDate()).padStart(2, '0'),
  ].join('-')
}
export function weekKeys(now) {
  return Array.from({ length: 7 }, (_, n) => {
    const day = new Date(now)
    day.setDate(day.getDate() + n - 6)
    return localDay(day)
  })
}
export function freshFocus() {
  return { work: 25, rest: 5, phase: 'work', deadline: 0, left: 1500000, state: 'ready', days: {} }
}
const integer = (n, max) => Number.isSafeInteger(n) && n > 0 && n <= max
export function restoreFocus(data) {
  if (
    !data ||
    !integer(data.work, 180) ||
    !integer(data.rest, 90) ||
    !['work', 'rest'].includes(data.phase) ||
    !['ready', 'running', 'paused'].includes(data.state) ||
    !integer(data.left, data[data.phase] * 60000) ||
    !(data.state === 'running' ? integer(data.deadline, 8640000000000000) : data.deadline === 0) ||
    !data.days ||
    typeof data.days !== 'object' ||
    Array.isArray(data.days)
  )
    throw Error('番茄钟记录无法读取，原件已保留。')
  const days = {}
  for (const [key, row] of Object.entries(data.days)) {
    if (/^\d{4}-\d{2}-\d{2}$/.test(key) && integer(row?.count, 100000) && integer(row.minutes, 10000000))
      days[key] = { minutes: row.minutes, count: row.count }
  }
  const { work, rest, phase, deadline, left, state } = data
  return { work, rest, phase, deadline, left, state, days }
}
export function advance(data, action, now, input = {}) {
  const next = restoreFocus(data)
  function prepare(phase) {
    next.phase = phase
    next.state = 'ready'
    next.deadline = 0
    next.left = next[phase] * 60000
  }
  if (next.state === 'running' && now >= next.deadline) {
    const ended = next.phase
    if (ended === 'work') {
      const day = localDay(next.deadline)
      const record = next.days[day] || { minutes: 0, count: 0 }
      next.days[day] = { minutes: record.minutes + next.work, count: record.count + 1 }
    }
    prepare(ended === 'work' ? 'rest' : 'work')
    return { next, ended }
  }
  switch (action) {
    case 'status':
      break
    case 'set':
      if (next.state !== 'ready' || !integer(input.work, 180) || !integer(input.rest, 90))
        throw Error('请先重置，专注为 1–180 分钟，休息为 1–90 分钟。')
      next.work = input.work
      next.rest = input.rest
      prepare(next.phase)
      break
    case 'start':
      if (next.state !== 'running') {
        next.deadline = now + next.left
        next.state = 'running'
      }
      break
    case 'pause':
      if (next.state === 'running') {
        next.left = Math.min(next[next.phase] * 60000, next.deadline - now)
        next.state = 'paused'
        next.deadline = 0
      }
      break
    case 'reset':
      prepare(next.phase)
      break
    case 'skip':
      prepare(next.phase === 'work' ? 'rest' : 'work')
      break
    case 'clear':
      next.days = {}
      break
    default:
      throw Error('未知的计时操作。')
  }
  return { next, ended: '' }
}
