export const maxPixels = 30_000_000
export function validRect(rect, display, mode) {
  if (
    !rect ||
    !display ||
    ![rect.x, rect.y, rect.width, rect.height, display.width, display.height].every(Number.isSafeInteger)
  )
    return false
  const min = mode === 'long' ? 96 : mode === 'color' ? 1 : 4
  return (
    rect.x >= 0 &&
    rect.y >= 0 &&
    rect.width >= min &&
    rect.height >= min &&
    rect.x + rect.width <= display.width &&
    rect.y + rect.height <= display.height
  )
}
export function sampleRows(data, width, height) {
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    data.length !== width * height * 4 ||
    width < 2 ||
    height < 2
  )
    throw Error('画面尺寸无效。')
  const cols = Math.min(88, width),
    sig = new Uint8Array(cols * height)
  // Ignore window edges and scrollbars. Average horizontal pairs to suppress render noise.
  for (let x = 0; x < cols; x++) {
    const offset = Math.min(width - 2, Math.floor(width * (0.019 + (0.944 * (x + 0.5)) / cols)))
    for (let y = 0; y < height; y++) {
      const p = 4 * (y * width + offset)
      sig[y * cols + x] =
        (data[p] + data[p + 1] * 2 + data[p + 2] + data[p + 4] + data[p + 5] * 2 + data[p + 6]) >> 3
    }
  }
  return { sig, cols, width, height }
}
export function alignRows(a, b) {
  if (a.width !== b.width || a.height !== b.height || a.cols !== b.cols) return { status: 'size' }
  const { cols, height: h } = a
  const distance = (y, z, stride = 1) => {
    const i = y * cols,
      j = z * cols
    let sum = 0
    for (let x = 0; x < cols; x += stride) sum += Math.min(70, Math.abs(a.sig[i + x] - b.sig[j + x]))
    return (sum * stride) / cols
  }
  let changed = 0,
    top = 0,
    bottom = h
  for (let y = 0; y < h; y++) {
    if (distance(y, y) > 1.15) {
      if (changed === 0) top = y
      bottom = y + 1
      changed++
    }
  }
  if (changed < Math.max(4, h * 0.007)) return { status: 'same' }
  // Protect fixed title bars and sticky footers while allowing for blank rows.
  top = Math.min(top, Math.floor(h * 0.24))
  bottom = Math.max(bottom, Math.ceil(h * 0.76))
  const span = bottom - top
  if (span < 50) return { status: 'uncertain' }
  const candidates = []
  const end = Math.floor(span * 0.82)
  for (let shift = 3; shift <= end; shift++) {
    const count = span - shift
    const step = Math.max(1, Math.floor(count / 108))
    let score = 0,
      used = 0
    for (let y = top + 2; y < bottom - shift - 2; y += step) {
      score += distance(y + shift, y, 3)
      used++
    }
    candidates.push({ shift, score: score / Math.max(1, used) })
  }
  candidates.sort((u, v) => u.score - v.score)
  const finalists = []
  for (const row of candidates.slice(0, 14)) {
    const n = row.shift
    let total = 0,
      signal = 0,
      matches = 0,
      bad = 0
    for (let y = top + 2; y < bottom - n - 2; y++) {
      const delta = distance(y + n, y)
      const texture = distance(y + n - 1, y) + distance(y + n + 1, y) - 2 * delta
      if (texture > 1.6) signal++
      if (delta < 2 && texture > 1.6) matches++
      if (delta > 5) bad++
      total += delta
    }
    const length = span - n - 4
    if (signal < Math.max(5, length * 0.016) || matches < 0.56 * signal || bad > 0.12 * length) continue
    finalists.push({ shift: n, score: total / length, matches })
  }
  finalists.sort((u, v) => u.score - v.score || v.matches - u.matches)
  const best = finalists[0]
  if (
    !best ||
    best.score > 3 ||
    finalists.some(
      row =>
        Math.abs(row.shift - best.shift) > 3 &&
        row.score < best.score + 0.18 &&
        row.matches > best.matches * 0.48
    )
  )
    return { status: 'uncertain' }
  // A seam in the middle of the matched band keeps both the original header and the latest footer.
  const overlapEnd = bottom - best.shift - 2
  const center = Math.floor((top + overlapEnd) / 2)
  let seam = center,
    min = Infinity
  for (let y = top + 3; y < overlapEnd; y++) {
    const error = distance(y + best.shift, y) + distance(y + best.shift - 1, y - 1) + Math.abs(center - y) / h
    if (error < min) {
      seam = y
      min = error
    }
  }
  return { status: 'ok', shift: best.shift, seam }
}
