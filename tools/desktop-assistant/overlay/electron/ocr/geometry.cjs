'use strict'
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const cross = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)
function hull(points) {
  const sorted = points.sort((a, b) => a.x - b.x || a.y - b.y)
  const result = []
  for (let pass = 0; pass < 2; pass++) {
    const first = result.length
    for (let i = 0; i < sorted.length; i++) {
      const p = sorted[pass ? sorted.length - 1 - i : i]
      while (result.length >= first + 2 && cross(result.at(-2), result.at(-1), p) <= 0) result.pop()
      result.push(p)
    }
    result.pop()
  }
  return result
}
// The narrow box on the DB score map follows the text baseline. Keep its angle
// until after recognition, but expose conservative original-image bounds to callers.
function outline(points) {
  const h = hull(points)
  let area = Infinity,
    best = null
  for (let i = 0; i < h.length; i++) {
    const p = h[i],
      q = h[(i + 1) % h.length]
    let a = Math.atan2(q.y - p.y, q.x - p.x)
    if (!Number.isFinite(a)) continue
    a -= (Math.round(a / (Math.PI / 2)) * Math.PI) / 2
    const c = Math.cos(a),
      s = Math.sin(a)
    let l = Infinity,
      r = -Infinity,
      t = Infinity,
      b = -Infinity
    for (const point of h) {
      const u = point.x * c + point.y * s,
        v = point.y * c - point.x * s
      if (u < l) l = u
      if (u > r) r = u
      if (v < t) t = v
      if (v > b) b = v
    }
    const w = r - l + 1,
      height = b - t + 1
    if (w * height >= area) continue
    area = w * height
    best = { cx: ((l + r) * c - (t + b) * s) / 2, cy: ((l + r) * s + (t + b) * c) / 2, w, h: height, a }
  }
  return best
}
function bounds(b, width, height) {
  const c = Math.abs(Math.cos(b.a)),
    s = Math.abs(Math.sin(b.a))
  const dx = (b.w * c + b.h * s) / 2,
    dy = (b.h * c + b.w * s) / 2
  const x = clamp(Math.floor(b.cx - dx), 0, width),
    y = clamp(Math.floor(b.cy - dy), 0, height)
  return {
    x,
    y,
    width: clamp(Math.ceil(b.cx + dx), x, width) - x,
    height: clamp(Math.ceil(b.cy + dy), y, height) - y,
  }
}
// Scan each foreground component once. Row extrema suffice to construct its convex hull.
function components(data, width, height, tile, scale, offset, threshold = 0.21) {
  const seen = new Uint8Array(width * height),
    queue = new Int32Array(seen.length)
  const left = new Int32Array(height).fill(width),
    right = new Int32Array(height).fill(-1)
  const results = []
  const step = [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1]
  for (let seed = 0; seed < data.length; seed++) {
    if (data[seed] < threshold || seen[seed]) continue
    let head = 0,
      n = 1,
      sum = 0,
      t = height,
      b = 0
    seen[seed] = 1
    queue[0] = seed
    while (head < n) {
      const at = queue[head++],
        y = Math.floor(at / width),
        x = at - y * width
      sum += data[at]
      if (x < left[y]) left[y] = x
      if (x > right[y]) right[y] = x
      if (y < t) t = y
      if (y > b) b = y
      for (let i = 0; i < 8; i++) {
        const k = at + step[i]
        if (k < 0 || k >= data.length || seen[k] || data[k] < threshold) continue
        if ((x === 0 || x === width - 1) && Math.abs((k % width) - x) > 1) continue
        queue[n++] = k
        seen[k] = 1
      }
    }
    const pts = []
    for (let y = t; y <= b; y++) {
      if (n >= 9 && sum / n >= 0.46 && right[y] >= 0) pts.push({ x: left[y], y }, { x: right[y], y })
      left[y] = width
      right[y] = -1
    }
    if (pts.length < 4) continue
    const box = outline(pts)
    if (!box || Math.min(box.w, box.h) < 2.4 || Math.max(box.w, box.h) < 4) continue
    const d = ((box.w * box.h) / (box.w + box.h)) * 0.76
    const cx = tile.x + (box.cx + 0.5 - offset.x) / scale,
      cy = tile.y + (box.cy + 0.5 - offset.y) / scale
    if (cx < tile.x || cy < tile.y || cx > tile.x + tile.width || cy > tile.y + tile.height) continue
    const r = { cx, cy, w: (box.w + d * 2) / scale, h: (box.h + d * 2) / scale, a: box.a, score: sum / n }
    const rect = bounds(r, tile.imageWidth, tile.imageHeight)
    if (rect.width < 2 || rect.height < 2) continue
    const edge =
      (tile.x && rect.x <= tile.x + 5) ||
      (tile.y && rect.y <= tile.y + 5) ||
      (tile.x + tile.width < tile.imageWidth && rect.x + rect.width >= tile.x + tile.width - 5) ||
      (tile.y + tile.height < tile.imageHeight && rect.y + rect.height >= tile.y + tile.height - 5)
    results.push({ ...r, ...rect, edge: !!edge })
    if (results.length > 2400) throw Error('LIMIT')
  }
  return results
}
function tiles(width, height, max = 1440, overlap = 192) {
  function axis(px) {
    if (px <= max) return [[0, px]]
    const n = Math.ceil((px - overlap) / (max - overlap))
    const size = Math.ceil((px + overlap * (n - 1)) / n)
    return Array.from({ length: n }, (_, i) => [Math.round((i * (px - size)) / (n - 1)), size])
  }
  return axis(height).flatMap(([y, h]) =>
    axis(width).map(([x, w]) => ({ x, y, width: w, height: h, imageWidth: width, imageHeight: height }))
  )
}
// Suppress repeated lines in overlap bands. Stitch a clipped line only when
// both neighbouring tiles end in the same band and the strokes line up.
function mergeTiles(parts) {
  const result = []
  for (const part of parts) {
    const old = result.length,
      add = []
    for (const b of part) {
      let duplicate = false
      for (let i = 0; i < old; i++) {
        const p = result[i]
        const dx = Math.min(b.x + b.width, p.x + p.width) - Math.max(b.x, p.x)
        const dy = Math.min(b.y + b.height, p.y + p.height) - Math.max(b.y, p.y)
        if (dx <= 0 || dy <= 0) continue
        if (dx * dy > 0.62 * Math.min(b.width * b.height, p.width * p.height)) {
          if (p.edge !== b.edge ? !b.edge : b.score > p.score) result[i] = b
          duplicate = true
          break
        }
        if (
          b.edge &&
          p.edge &&
          dy > 0.7 * Math.min(b.height, p.height) &&
          dx > Math.min(36, b.width * 0.35, p.width * 0.35) &&
          Math.abs(b.a - p.a) < 0.09 &&
          Math.abs(b.a) < 0.1
        ) {
          const x = Math.min(p.x, b.x),
            right = Math.max(p.x + p.width, b.x + b.width)
          const best = b.score > p.score ? b : p
          result[i] = { ...best, x, width: right - x, w: right - x, cx: (x + right) / 2 }
          duplicate = true
          break
        }
      }
      if (!duplicate) add.push(b)
    }
    result.push(...add)
  }
  return result
}
module.exports = { clamp, components, tiles, mergeTiles, bounds }
