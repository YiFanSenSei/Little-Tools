'use strict'
// CTC emits blank at index zero. The model's last class is a real space.
// Save confidence for review, without replacing uncertain characters with guesses.
function decodeText(probs, steps, size, index, dictionary, raster) {
  if (size !== dictionary.length) throw Error('MODEL')
  let previous = 0,
    score = 0,
    count = 0,
    space = false,
    tokens = [],
    weak = 1
  let at = index * steps * size
  for (let step = 0; step < steps; step++, at += size) {
    let code = 0,
      confidence = probs[at]
    for (let k = 1; k < size; k++) {
      const f = probs[at + k]
      if (f > confidence) {
        confidence = f
        code = k
      }
    }
    if (code !== previous && code) {
      score += confidence
      weak = Math.min(weak, confidence)
      const char = dictionary[code]
      tokens.push({ char, space, center: raster ? ((step + 0.5) * raster.width) / steps : 0 })
      space = !char.trim()
      count++
    }
    previous = code
  }
  return { text: clean(spacedText(tokens, raster), !!raster), confidence: score / (count || 1), weak }
}
// CTC can skip a real space between Han and numbers, or insert one between
// adjacent Han glyphs. Use the model's character centres to inspect the actual
// gap on the rectified 48-pixel line. Do not split identifiers or add glyphs.
function spacedText(tokens, raster) {
  const plain = tokens.map((t) => t.char).join('')
  if (!raster || !/[\u3400-\u9fff]/.test(plain)) return plain
  const { input, base, width, cw } = raster
  const ink = new Float32Array(cw).fill(1)
  const histogram = new Uint32Array(256)
  const plane = width * 48
  for (let y = 0; y < 48; y++) {
    let at = base + y * width
    for (let x = 0; x < cw; x++, at++) {
      const v = (input[at] + 2 * input[at + plane] + input[at + 2 * plane]) * 0.25
      if (v < ink[x]) ink[x] = v
      histogram[Math.round((v + 1) * 127.5)]++
    }
  }
  function percentile(p) {
    let n = 0
    for (let i = 0; i < 256; i++) if ((n += histogram[i]) > cw * 48 * p) return i
    return 255
  }
  const lo = percentile(0.035),
    hi = percentile(0.8)
  if (hi - lo < 22) return plain
  const cutoff = (hi - 0.36 * (hi - lo)) / 127.5 - 1
  const han = (c) => /[\u3400-\u9fff]/.test(c)
  const word = (c) => han(c) || /[A-Za-z0-9·]/.test(c)
  let out = '',
    prior
  for (const token of tokens) {
    const c = token.char
    if (!c.trim()) continue
    if (prior) {
      const p = prior.char
      let gap = token.space
      if (word(p) && word(c) && (han(p) || han(c))) {
        const both = han(p) && han(c)
        const start = Math.max(0, Math.round(prior.center)),
          end = Math.min(cw, Math.round(token.center))
        const middle = (start + end) / 2
        let blank = 0,
          best = 0
        for (let x = start; x < end; x++) {
          if (ink[x] < cutoff) {
            blank = 0
            continue
          }
          blank++
          if (Math.abs(x + 0.5 - blank / 2 - middle) <= Math.max(6, (end - start) * 0.27))
            best = Math.max(best, blank)
        }
        // Narrow upright strokes (notably a final 1) can have a large side bearing.
        // Require more evidence before splitting a tightly typeset date or ID.
        const threshold = /[1Il]/.test(p + c) && end - start <= 32 ? 14 : 10
        const separated = both
          ? (best >= 14 || (gap && best >= 10)) && end - start >= 36
          : best >= threshold && end - start >= 22
        gap = separated || (!both && gap)
      }
      if (gap) out += ' '
    }
    out += c
    prior = token
  }
  return out
}
function clean(value, positioned = false) {
  const content = value.trim()
  return (positioned ? content : content.replace(/([\u3400-\u9fff]) +(?=[\u3400-\u9fff])/g, '$1')).replace(
    /((?:19|20)\d{2}([./-])(?:0[1-9]|1[012])\2(?:0[1-9]|[12]\d|3[01])|(?:19|20)\d{2}年\d{1,2}月\d{1,2}日)(?=(?:[01]\d|2[0-3])[:：][0-5]\d)/g,
    '$1 '
  )
}
// A stable set of aligned starts across multiple rows lets TSV preserve a blank
// cell. A title or an unrelated paragraph must not be treated as a table row.
function alignTable(rows) {
  const anchors = []
  for (const row of rows) {
    if (row.items.length < 2) continue
    const used = new Set()
    for (const b of row.items) {
      let a = anchors.find(
        (v) => !used.has(v) && Math.abs(v.x - b.x) < Math.max(5, 0.58 * Math.min(v.h, b.height))
      )
      if (!a) {
        a = { x: b.x, h: b.height, count: 0 }
        anchors.push(a)
      }
      a.x = (a.x * a.count + b.x) / (a.count + 1)
      a.count++
      used.add(a)
      b.anchor = a
    }
  }
  const columns = anchors.filter((a) => a.count >= 2).sort((a, b) => a.x - b.x)
  if (columns.length < 2 || columns.length > 40) return
  const eligible = rows.filter((r) => r.items.length > 1 && r.items.every((b) => columns.includes(b.anchor)))
  if (eligible.length < 2 || !eligible.some((r) => r.items.length === columns.length)) return
  for (const row of eligible) {
    const fields = Array(columns.length).fill('')
    for (const b of row.items) fields[columns.indexOf(b.anchor)] = b.text
    row.table = fields.join('\t')
  }
}
// Mark visually ambiguous codes and a horizontal stroke between Han characters
// for review. Never autocorrect the contents of a name, number or identifier.
function ambiguous(text) {
  if (/[\u3400-\u9fff][-–—][\u3400-\u9fff]/.test(text)) return true
  return (text.match(/[a-z\d]+/gi) || []).some(
    (token) => /[0O1Il]{3}/.test(token) && /\d/.test(token) && /[a-z]/i.test(token)
  )
}
function layout(lines, language = '', angle = 0) {
  const arranged = lines.map((b) => {
    let x = b.x,
      y = b.y,
      w = b.width,
      h = b.height
    if (angle === 90) {
      x = b.y
      y = -b.x - b.width
      w = b.height
      h = b.width
    }
    if (angle === 270) {
      x = -b.y - b.height
      y = b.x
      w = b.height
      h = b.width
    }
    if (angle === 180) {
      x = -b.x - b.width
      y = -b.y - b.height
    }
    return { ...b, x, y, width: w, height: h, cy: y + h / 2, source: b }
  })
  const sorted = arranged
    .filter(
      (l) =>
        l.text &&
        l.confidence >= 0.48 &&
        !(l.text.length === 1 && l.confidence < 0.56) &&
        !(l.text.length === 1 && l.confidence < 0.78 && !/[\p{L}\p{N}]/u.test(l.text))
    )
    .sort((a, b) => a.cy - b.cy)
  const rows = []
  for (const b of sorted) {
    let row = rows.at(-1)
    if (!row || Math.abs(b.cy - row.y) > 0.48 * Math.min(row.h, b.height)) {
      row = { y: b.cy, h: b.height, items: [] }
      rows.push(row)
    }
    row.items.push(b)
  }
  // Repeated favourite icons in a grid are often recognized as lines of
  // stars and a few isolated pictograms. Keep actual labels and numeric cells.
  const decorative = (row) => row.items.filter((b) => /^[☆★]$/.test(b.text)).length >= 3
  const grid = rows.filter(decorative).length >= 2
  for (const row of rows) {
    row.items.sort((a, b) => a.x - b.x)
    if (grid && decorative(row))
      row.items = row.items.filter(
        (b) =>
          !/^[☆★]$/.test(b.text) &&
          !(b.width <= b.height * 1.25 && b.text.length <= 2 && !/^\d+$/.test(b.text) && b.confidence < 0.98)
      )
  }
  const visible = rows.filter((row) => row.items.length)
  alignTable(visible)
  const boxes = []
  const text = visible
    .map((row, index) => {
      let line = '',
        last
      for (const b of row.items) {
        if (last) line += b.x - last.x - last.width > Math.min(last.height, b.height) * 1.35 ? '\t' : ' '
        line += b.text
        const { x, y, width, height, confidence } = b.source
        boxes.push({
          text: b.text,
          x,
          y,
          width,
          height,
          row: index,
          confidence: Math.round(confidence * 1000) / 1000,
          uncertain: confidence < 0.9 || b.weak < 0.5 || Math.min(width, height) <= 12 || ambiguous(b.text),
        })
        last = b
      }
      return row.table ?? line
    })
    .join('\n')
  const han = /[\u3400-\u9fff]/.test(text),
    latin = /[a-z]/i.test(text)
  return {
    text,
    angle,
    language: han ? (latin ? '中英混合' : '中文') : latin ? '英文' : language || '自动',
    boxes,
    engine: 'PP-OCRv6',
    uncertain: boxes.filter((b) => b.uncertain).length,
  }
}
module.exports = { layout, decodeText, clean }
