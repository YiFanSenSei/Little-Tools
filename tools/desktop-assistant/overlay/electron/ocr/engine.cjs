'use strict'
const fs = require('node:fs')
const { join, dirname } = require('node:path')
const { createHash } = require('node:crypto')
const { availableParallelism } = require('node:os')
const { components, tiles, mergeTiles, clamp } = require('./geometry.cjs')
const { decode, detection, line, sample, exposure, numericSpacing } = require('./image.cjs')
const { layout, decodeText } = require('./layout.cjs')

// Only this isolated process loads the native extension. Disable runtime
// telemetry before loading it, including on Windows with the 1DS provider.
process.env.ORT_DISABLE_TELEMETRY = '1'
const ort = require('onnxruntime-node')
const root = dirname(require.resolve('@img-text-selection/model-ppocrv6-small/package.json'))
const hashes = require('./model-hashes.json')
function asset(name) {
  const bytes = fs.readFileSync(join(root, name))
  if (createHash('sha256').update(bytes).digest('hex') !== hashes[name]) throw Error('MODEL')
  return bytes
}
const dictionary = ['', ...JSON.parse(asset('dictionary.json').toString('utf8')), ' ']
const scope = {}
async function run(key, data, dims) {
  const session = (scope[key] ??= await ort.InferenceSession.create(asset(key + '.onnx'), {
    executionProviders: ['cpu'],
    intraOpNumThreads: clamp(availableParallelism() - 1, 1, 4),
    interOpNumThreads: 1,
    enableCpuMemArena: false,
    enableMemPattern: false,
    graphOptimizationLevel: 'all',
    extra: { session: { 'intra_op.allow_spinning': '0', 'inter_op.allow_spinning': '0' } },
  }))
  const t = new ort.Tensor('float32', data, dims)
  try {
    return (await session.run({ [session.inputNames[0]]: t }))[session.outputNames[0]]
  } finally {
    t.dispose()
  }
}
async function detect(image, tile, fine) {
  const opts = exposure(image, tile, fine)
  if (opts.flat && tile.width * tile.height < 250000) return []
  const scale = Math.min(
    fine ? 3 : 2.2,
    (fine ? 1664 : 1376) / Math.max(tile.width, tile.height),
    Math.sqrt((fine ? 1750000 : 1024000) / (tile.width * tile.height))
  )
  const { input, w, h, offset } = detection(image, tile, scale, opts)
  const out = await run('det', input, [1, 3, h, w])
  try {
    return components(out.data, w, h, tile, scale, offset, fine ? 0.17 : 0.21)
  } finally {
    out.dispose()
  }
}
async function readLines(image, boxes, padding = 1, boost = false) {
  const samples = boxes
    .map((box) => ({ ...line(image, box, padding, boost), box }))
    .sort((a, b) => a.cw - b.cw)
  const output = []
  for (let cursor = 0; cursor < samples.length; ) {
    const from = cursor
    // Bound logits memory even when a single very wide line fills the batch.
    while (
      cursor < samples.length &&
      cursor - from < 6 &&
      (cursor === from || samples[cursor].cw * (cursor - from + 1) <= 2450)
    )
      cursor++
    const batch = samples.slice(from, cursor),
      w = Math.max(320, Math.ceil(batch.at(-1).cw / 8) * 8)
    const input = new Float32Array(batch.length * 3 * 48 * w)
    for (let i = 0; i < batch.length; i++) {
      const { cw, rect, tables } = batch[i]
      sample(image, input, i * 3 * 48 * w, w, 48, rect, 0, 0, cw, 48, tables, 1)
    }
    const out = await run('rec', input, [batch.length, 3, 48, w])
    try {
      for (let i = 0; i < batch.length; i++) {
        const r = decodeText(out.data, out.dims[1], out.dims[2], i, dictionary, {
          input,
          base: i * 3 * 48 * w,
          width: w,
          cw: batch[i].cw,
        })
        output.push({ ...batch[i].box, ...r })
      }
    } finally {
      out.dispose()
    }
  }
  return output
}
function candidateQuality(r) {
  return r.text ? r.confidence + 0.06 * r.weak + Math.min(16, Array.from(r.text).length) * 0.002 : 0
}
// Probe only anomalous, elongated lines in the opposite direction. Re-read
// a whole page only when an alternative orientation wins on both confidence
// and legible character count. The source raster and stored boxes never rotate.
async function orient(image, lines) {
  const elongated = lines.filter((b) => Math.max(b.w, b.h) > Math.min(b.w, b.h) * 2.8)
  const tall = elongated.filter((b) => b.h > b.w).length > elongated.length * 0.65
  const sample = elongated
    .filter((b) => b.h > b.w === tall)
    .sort((a, b) => Math.max(b.h, b.w) - Math.max(a.h, a.w))
    .slice(0, 4)
  const readable = (b) =>
    b.confidence >= 0.86 &&
    b.text.replace(/\s/g, '').length >= Math.max(2, 0.34 * Math.max(b.w / b.h, b.h / b.w))
  if (!sample.length || sample.filter(readable).length > sample.length * 0.5)
    return { lines, angle: tall ? 90 : 0 }
  const alternate = await readLines(
    image,
    sample.map((b) => ({ ...b, reversed: true }))
  )
  const strength = (items) =>
    items.reduce(
      (total, b) => total + Math.max(0, b.confidence - 0.45) * Math.min(32, Array.from(b.text.trim()).length),
      0
    )
  if (
    alternate.filter(readable).length <= sample.length * 0.5 ||
    strength(alternate) < strength(sample) * 1.32 + 1
  )
    return { lines, angle: tall ? 90 : 0 }
  const flipped = await readLines(
    image,
    lines.map((b) => ({ ...b, reversed: true }))
  )
  return { lines: flipped, angle: tall ? 270 : 180 }
}
async function recognize(file, language, mode = 'auto', region) {
  const info = await fs.promises.stat(file)
  if (info.size > 96 * 1024 ** 2) throw Error('SIZE')
  const image = decode(await fs.promises.readFile(file), region)
  const fine = mode === 'fine'
  const list = tiles(image.width, image.height, fine ? 1104 : 1440),
    parts = []
  let total = 0
  for (const tile of list) {
    const boxes = await detect(image, tile, fine)
    total += boxes.length
    if (total > 3600) throw Error('LIMIT')
    parts.push(boxes)
  }
  let boxes = mergeTiles(parts)
  if (!boxes.length && !fine && list.length === 1) {
    boxes = await detect(image, list[0], true)
  }
  if (boxes.length > 2400) throw Error('LIMIT')
  const { lines, angle } = await orient(image, await readLines(image, boxes))
  // A second crop can recover punctuation or a clipped ascender. Compare actual
  // CTC predictions only, never invent or dictionary-correct a number or name.
  const weak = lines
    .filter((b) => !b.text || b.weak < (fine ? 0.72 : 0.43) || b.confidence < (fine ? 0.97 : 0.86))
    .sort((a, b) => a.confidence - b.confidence)
    .slice(0, fine ? 120 : 32)
  if (weak.length) {
    const candidates = await readLines(
      image,
      weak.map((b, key) => ({ ...b, key })),
      1.19,
      true
    )
    for (const b of candidates) {
      const prior = weak[b.key]
      if (prior && candidateQuality(b) > candidateQuality(prior) + 0.008) Object.assign(prior, b)
    }
  }
  for (const b of lines) b.text = numericSpacing(image, b)
  return layout(lines, language, angle)
}
module.exports = { recognize }
