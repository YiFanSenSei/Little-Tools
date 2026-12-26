'use strict'
const { clamp } = require('./geometry.cjs')
const { PNG } = require('pngjs')
const means = [0.485, 0.456, 0.406],
  deviations = [0.229, 0.224, 0.225]
function decode(bytes, region) {
  if (
    bytes.length < 33 ||
    bytes.length > 96 * 1024 ** 2 ||
    bytes.toString('hex', 0, 8) !== '89504e470d0a1a0a'
  )
    throw Error('FORMAT')
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20)
  if (!width || !height || width * height > 32000000 || Math.max(width, height) > 30000) throw Error('SIZE')
  // The application always encodes non-interlaced PNGs before recognition.
  if (bytes[28] !== 0) throw Error('FORMAT')
  let image = PNG.sync.read(bytes)
  if (region) {
    const { x, y, width: w, height: h } = region
    if (
      ![x, y, w, h].every(Number.isInteger) ||
      x < 0 ||
      y < 0 ||
      w < 4 ||
      h < 4 ||
      x + w > width ||
      y + h > height
    )
      throw Error('REGION')
    const data = Buffer.alloc(w * h * 4)
    for (let i = 0; i < h; i++) {
      const at = ((i + y) * width + x) * 4
      data.set(image.data.subarray(at, at + w * 4), i * w * 4)
    }
    image = { width: w, height: h, data }
  }
  const { data } = image
  let ink = 0,
    mass = 0
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3]
    ink += (data[i] + data[i + 1] * 2 + data[i + 2]) * a
    mass += a
  }
  const background = ink > 4 * mass * 154 ? 0 : 255
  if (mass !== image.width * image.height * 255) {
    for (let i = 0; i < data.length; i += 4) {
      const alpha = data[i + 3] / 255
      if (alpha === 1) continue
      for (let j = i; j <= i + 2; j++) data[j] = Math.round(data[j] * alpha + background * (1 - alpha))
      data[i + 3] = 255
    }
  }
  return image
}
function exposure(image, tile, boost = false) {
  const { data, width } = image
  const hist = new Uint32Array(256)
  const step = Math.max(1, Math.floor(Math.sqrt((tile.width * tile.height) / 260000)))
  let n = 0
  for (let y = tile.y; y < tile.y + tile.height; y += step) {
    for (let x = tile.x; x < tile.x + tile.width; x += step) {
      const i = (y * width + x) * 4
      hist[(data[i] + 2 * data[i + 1] + data[i + 2]) >> 2]++
      n++
    }
  }
  function percentile(p) {
    let count = 0
    for (let i = 0; i < 256; i++) if ((count += hist[i]) > n * p) return i
    return 255
  }
  const lo = percentile(0.002),
    hi = percentile(0.998),
    mid = percentile(0.5)
  const range = hi - lo
  const invert = mid < 115,
    expand = (boost || range < 130) && range >= 6
  const contrast = expand ? Math.min(7, 232 / range) : 1
  const adjust = expand ? (mid < 128 ? 6 - lo * contrast : 249 - hi * contrast) : 0
  return { invert, lo, hi, contrast, adjust, flat: hist[mid] === n }
}
function maps(opts, det) {
  const lookup = []
  for (let channel = 0; channel < 3; channel++) {
    const data = new Float32Array(256)
    for (let i = 0; i < 256; i++) {
      let v = clamp(i * opts.contrast + opts.adjust, 0, 255)
      if (opts.invert) v = 255 - v
      data[i] = det ? (v / 255 - means[channel]) / deviations[channel] : v / 127.5 - 1
    }
    lookup.push(data)
  }
  return lookup
}
// Bilinear RGB -> contiguous BGR float planes. Keep a real border around edge glyphs.
function sample(image, target, base, w, h, rect, dx, dy, cw, ch, tables, fill) {
  const { width, height, data } = image,
    plane = w * h
  const c = Math.cos(rect.a),
    s = Math.sin(rect.a)
  const xx = (c * rect.w) / cw,
    xy = (s * rect.w) / cw,
    yx = (-s * rect.h) / ch,
    yy = (c * rect.h) / ch
  const sx = rect.cx - 0.5 - ((cw - 1) * xx) / 2 - ((ch - 1) * yx) / 2,
    sy = rect.cy - 0.5 - ((cw - 1) * xy) / 2 - ((ch - 1) * yy) / 2
  for (let y = 0; y < ch; y++) {
    let i = base + (dy + y) * w + dx
    for (let x = 0; x < cw; x++, i++) {
      const u = sx + y * yx + x * xx,
        v = sy + y * yy + x * xy
      if (fill !== undefined && (u < -0.5 || v < -0.5 || u > width - 0.5 || v > height - 0.5)) {
        target[i] = target[i + plane] = target[i + 2 * plane] = fill
        continue
      }
      const a = clamp(u, 0, width - 1),
        b = clamp(v, 0, height - 1)
      const l = Math.floor(a),
        t = Math.floor(b),
        fx = a - l,
        fy = b - t
      const tl = (t * width + l) * 4,
        tr = tl + (l < width - 1 ? 4 : 0),
        bl = tl + (t < height - 1 ? 4 * width : 0),
        br = bl + tr - tl
      for (let k = 0; k < 3; k++) {
        const j = 2 - k
        const top = data[tl + j] + fx * (data[tr + j] - data[tl + j]),
          bottom = data[bl + j] + fx * (data[br + j] - data[bl + j])
        target[i + k * plane] = tables[k][Math.round(top + (bottom - top) * fy)]
      }
    }
  }
}
function detection(image, tile, scale, opts) {
  const { x, y, width, height } = tile,
    cw = Math.round(width * scale),
    ch = Math.round(height * scale)
  const w = Math.ceil((cw + 36) / 32) * 32,
    h = Math.ceil((ch + 36) / 32) * 32
  const offset = { x: Math.floor((w - cw) / 2), y: Math.floor((h - ch) / 2) }
  const input = new Float32Array(3 * w * h)
  const table = maps(opts, true)
  for (let k = 0; k < 3; k++)
    input.fill(table[k][opts.invert ? opts.lo : opts.hi], k * w * h, (k + 1) * w * h)
  sample(
    image,
    input,
    0,
    w,
    h,
    { cx: x + width / 2, cy: y + height / 2, w: width, h: height, a: 0 },
    offset.x,
    offset.y,
    cw,
    ch,
    table
  )
  return { input, offset, w, h }
}
function line(image, box, padding = 1, boost = false) {
  const tall = box.h > box.w * 1.65
  const rect = tall ? { ...box, w: box.h, h: box.w, a: box.a + Math.PI / 2 } : { ...box }
  if (box.reversed) rect.a += Math.PI
  rect.w += rect.h * (padding - 1) * 0.5
  rect.h *= padding
  const opts = exposure(image, box, boost)
  const cw = clamp(Math.ceil((rect.w * 48) / rect.h), 8, 3200)
  return { cw, rect, tables: maps(opts, false) }
}
// Reconstruct a space only when two groups of pure digits are separated by
// actual empty pixels. An identifier without a visual gap is left untouched.
function numericSpacing(image, b) {
  if (!/^\d{6,100}$/.test(b.text) || Math.abs(b.a) > 0.045 || b.width < 48) return b.text
  const { lo, hi, invert } = exposure(image, b)
  if (hi - lo < 12) return b.text
  const cutoff = (lo + hi) / 2,
    runs = []
  let start = -1
  for (let x = b.x; x < b.x + b.width; x++) {
    let ink = false
    for (let y = b.y; y < b.y + b.height; y++) {
      const i = (y * image.width + x) * 4
      const gray = (image.data[i] + 2 * image.data[i + 1] + image.data[i + 2]) / 4
      if (invert ? gray > cutoff : gray < cutoff) {
        ink = true
        break
      }
    }
    if (ink && start < 0) start = x
    if (!ink && start >= 0) {
      runs.push([start, x])
      start = -1
    }
  }
  if (start >= 0) runs.push([start, b.x + b.width])
  if (runs.length !== b.text.length) return b.text
  const gaps = runs.slice(1).map(([x], i) => x - runs[i][1])
  const median = [...gaps].sort((a, b) => a - b)[Math.floor(gaps.length / 2)]
  const threshold = Math.max(4, median * 2.35, ((runs.at(-1)[1] - runs[0][0]) / runs.length) * 0.61)
  return [...b.text].map((v, i) => (i && gaps[i - 1] > threshold ? ' ' + v : v)).join('')
}
module.exports = { decode, detection, line, sample, exposure, numericSpacing }
