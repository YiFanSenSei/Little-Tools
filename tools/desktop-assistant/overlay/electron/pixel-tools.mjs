export function colorText(r, g, b) {
  const channels = [r, g, b].map(n => Math.min(255, Math.max(0, Math.round(n) || 0)))
  return {
    hex:
      '#' +
      channels
        .map(n => n.toString(16).padStart(2, '0'))
        .join('')
        .toUpperCase(),
    rgb: 'rgb(' + channels.join(', ') + ')',
  }
}
export function nearColor(data, w, x, y) {
  const offset = (y * w + x) * 4
  return [data[offset], data[offset + 1], data[offset + 2]]
}
// Learn dominant border colors. Start only on the outer edge, or at an explicit background sample.
// Matching color behind a closed outline remains intact. Keep the source alpha as an upper bound.
export function matte(data, w, h, tolerance = 38, feather = 10, pick = null) {
  const size = w * h
  if (
    !Number.isSafeInteger(w) ||
    !Number.isSafeInteger(h) ||
    w < 1 ||
    h < 1 ||
    size > 16000000 ||
    data.length !== 4 * size
  )
    throw Error('请使用不超过 1600 万像素的图片。')
  const queue = new Uint32Array(size),
    visited = new Uint8Array(size)
  const alpha = new Uint8ClampedArray(size)
  const colors = new Map()
  const samples = []
  let first = 0,
    end = 0
  const pixels = []
  if (pick) {
    const { x, y } = pick
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= w || y < 0 || y >= h)
      throw Error('请选择背景。')
    samples.push(nearColor(data, w, x, y))
    pixels.push(y * w + x)
  } else {
    for (let x = 0; x < w; x++) pixels.push(x, (h - 1) * w + x)
    for (let y = 1; y < h - 1; y++) pixels.push(w * y, w * y + w - 1)
    for (const i of pixels) {
      const p = i * 4
      if (data[p + 3] < 16) continue
      const r = data[p],
        g = data[p + 1],
        b = data[p + 2]
      const key = (r >> 4) * 256 + (g >> 4) * 16 + (b >> 4)
      if (!colors.has(key)) colors.set(key, [0, 0, 0, 0])
      const bin = colors.get(key)
      bin[0] += r
      bin[1] += g
      bin[2] += b
      bin[3]++
    }
    const bins = [...colors.values()].sort((a, b) => b[3] - a[3])
    for (const row of bins.slice(0, 5)) {
      if (row !== bins[0] && row[3] < pixels.length * 0.085) break
      samples.push(row.slice(0, 3).map(n => n / row[3]))
    }
  }
  for (let i = 0; i < size; i++) alpha[i] = data[i * 4 + 3]
  if (!samples.length) return alpha
  const limit = Math.max(1, tolerance) + Math.max(feather, 0)
  function visit(i) {
    if (visited[i]) return
    visited[i] = 1
    const p = i * 4
    let distance = Infinity
    for (let k = 0; k < samples.length; k++) {
      const c = samples[k],
        r = data[p] - c[0],
        g = data[p + 1] - c[1],
        b = data[p + 2] - c[2]
      distance = Math.min(distance, r * r * 0.3 + g * g * 0.55 + b * b * 0.15)
    }
    if (!alpha[i] || distance <= limit * limit) {
      const fraction = feather ? Math.min(1, Math.max(0, (Math.sqrt(distance) - tolerance) / feather)) : 0
      alpha[i] = alpha[i] * fraction * fraction * (3 - 2 * fraction)
      queue[end++] = i
    }
  }
  for (const i of pixels) visit(i)
  while (first < end) {
    const i = queue[first++],
      x = i % w
    if (x > 0) visit(i - 1)
    if (x < w - 1) visit(i + 1)
    if (i >= w) visit(i - w)
    if (i < size - w) visit(i + w)
  }
  return alpha
}
export function brush(mask, source, w, h, x, y, radius, restore) {
  const r = Math.max(1, radius)
  for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(h - 1, Math.ceil(y + r)); j++) {
    for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(w - 1, Math.ceil(x + r)); i++) {
      const offset = j * w + i
      const d = (i - x) ** 2 + (j - y) ** 2
      if (d <= r * r) mask[offset] = restore ? source[offset * 4 + 3] : 0
    }
  }
}
