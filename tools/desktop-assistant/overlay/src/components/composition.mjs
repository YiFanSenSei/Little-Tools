// Preserve every original pixel. Candidate offsets need multiple distinctive
// matching rows spread across the overlap, not just blank page margins.
export function seam(a, b, width = 64) {
  const h1 = Math.floor(a.length / width),
    h2 = Math.floor(b.length / width)
  const max = Math.min(h1 - 1, h2 - 1)
  if (max < 20) return 0
  function fingerprint(buf, row) {
    let n = 0,
      lo = 255,
      hi = 0
    for (let i = 0; i < width; i++) {
      const v = buf[row * width + i]
      lo = Math.min(lo, v)
      hi = Math.max(hi, v)
      n = (Math.imul(n, 31) + (v >> 3)) | 0
    }
    return hi - lo > 22 ? n : null
  }
  const first = new Map(),
    votes = new Map()
  for (let y = h1 - max; y < h1; y++) {
    const f = fingerprint(a, y)
    if (f === null) continue
    if (!first.has(f)) first.set(f, [])
    const rows = first.get(f)
    if (rows.length <= 12) rows.push(y)
  }
  for (let y = 0; y < max; y++) {
    const f = fingerprint(b, y),
      rows = first.get(f)
    if (!rows || rows.length > 12) continue
    for (const pos of rows) {
      const lines = y + h1 - pos
      if (lines >= 20 && lines <= max) votes.set(lines, (votes.get(lines) || 0) + 1)
    }
  }
  const ordered = [...votes.entries()].sort((a, b) => b[1] - a[1])
  if (ordered.length < 1 || ordered[0][1] < 4) return 0
  const candidates = []
  for (const [overlap, count] of ordered.slice(0, 8)) {
    if (count < 4 || count < ordered[0][1] * 0.45) break
    let sum = 0,
      total = 0,
      blocks = 0
    for (let i = 0; i < overlap; i += Math.max(1, Math.floor(overlap / 240))) {
      const start = (h1 - overlap + i) * width
      let delta = 0
      for (let x = 0; x < width; x++) delta += Math.abs(a[start + x] - b[i * width + x])
      sum += Math.min(60, delta / width)
      total++
      if (delta < width * 4 && fingerprint(b, i) !== null) blocks |= 1 << Math.floor((i * 4) / overlap)
    }
    if (sum / total <= 3.5 && blocks.toString(2).replaceAll('0', '').length >= 2)
      candidates.push({ overlap, count })
  }
  if (candidates.length > 1 && candidates[1].count > candidates[0].count * 0.65) return 0
  return candidates[0]?.overlap || 0
}

export function privateBoxes(boxes, width, height) {
  if (!Array.isArray(boxes)) return []
  const result = []
  // Account for an address or phone number detected as several nearby fragments.
  const joined = []
  for (const b of boxes) {
    if (!b || ![b.x, b.y, b.width, b.height].every(Number.isFinite)) continue
    const last = joined.at(-1)
    if (last && Number.isSafeInteger(b.row) && b.row === last.row &&
        b.x - last.x - last.width < Math.max(b.height, last.height) * 1.5) {
      const right = Math.max(last.x + last.width, b.x + b.width)
      const bottom = Math.max(last.y + last.height, b.y + b.height)
      last.x = Math.min(last.x, b.x)
      last.y = Math.min(last.y, b.y)
      last.width = right - last.x
      last.height = bottom - last.y
      last.text += ' ' + b.text
    } else joined.push({ ...b })
  }
  for (const b of joined) {
    const value = String(b.text).normalize('NFKC').replace(/\s/g, '')
    if (
      !/(?:1[3-9]\d{9}|[\w.%+-]+@[\w.-]{3,}|(?:\d[- ]*){15,19}|(?:密码|口令|验证码|password|api[_-]?key|token)[:=：]?\S+)/i.test(
        value
      )
    )
      continue
    const x = Math.max(0, b.x - 6),
      y = Math.max(0, b.y - 5)
    const right = Math.min(width, b.x + b.width + 6),
      bottom = Math.min(height, b.y + b.height + 5)
    if (right > x && bottom > y) result.push({ x, y, width: right - x, height: bottom - y })
  }
  return result
}
