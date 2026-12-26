import test from 'node:test'
import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import png from 'pngjs'
import { privateBoxes } from '../src/components/composition.mjs'
import { configureOcr, recognize, stopOcr } from '../electron/capture-ocr.mjs'
import geometry from '../electron/ocr/geometry.cjs'
import image from '../electron/ocr/image.cjs'
import layout from '../electron/ocr/layout.cjs'
import { routeCommand } from '../electron/tool-routing.mjs'

const { tiles, mergeTiles, components, bounds } = geometry
const square = (text, x, y, width = 50, extra = {}) => ({
  text,
  x,
  y,
  width,
  height: 20,
  cx: x + width / 2,
  cy: y + 10,
  confidence: 0.99,
  weak: 0.9,
  score: 0.9,
  ...extra,
})
test('decoder collapses adjacent repeats, not digits separated by blanks', () => {
  const labels = ['', '中', '2', ' ']
  const codes = [1, 1, 0, 1, 3, 2, 0, 2, 2, 0]
  const tensor = Float32Array.from(codes.flatMap((code) => labels.map((_, i) => (i === code ? 0.95 : 0))))
  const decoded = layout.decodeText(tensor, codes.length, labels.length, 0, labels)
  assert.equal(decoded.text, '中中 22')
  assert.ok(decoded.confidence > 0.94)
  assert.throws(() => layout.decodeText(tensor, 1, 2, 0, labels), /MODEL/)
  assert.equal(layout.clean('测 试 2026.12.0817:52:07'), '测试 2026.12.08 17:52:07')
  assert.equal(layout.clean('20260101103059 project_12.0'), '20260101103059 project_12.0')
})
test('row order, TSV empty cells, low confidence and tiny glyphs are preserved for review', () => {
  const result = layout.layout([
    square('36', 250, 80),
    square('单价', 130, 1),
    square('书', 0, 40),
    square('合计', 0, 81),
    square('小计', 250, 0),
    square('项目', 0, 0),
    square('36', 250, 42),
    square('12', 130, 40, 50, { weak: 0.35 }),
    square('备注', 0, 128, 50, { height: 11 }),
  ])
  assert.equal(result.text, '项目\t单价\t小计\n书\t12\t36\n合计\t\t36\n备注')
  assert.equal(result.uncertain, 2)
  assert.deepEqual(
    result.boxes.filter((b) => b.uncertain).map((b) => b.row),
    [1, 3]
  )
  assert.equal(layout.layout([square('_', 1, 1, 30, { confidence: 0.57 })]).text, '')
})
test('tiled inference covers the complete image with overlap and no duplicate or clipped lines', () => {
  for (const [w, h] of [
    [1, 1],
    [1280, 30000],
    [10240, 390],
    [1920, 1080],
    [1441, 1441],
  ]) {
    const list = tiles(w, h)
    for (const t of list) {
      assert.ok(t.x >= 0 && t.y >= 0 && t.width <= 1440 && t.height <= 1440)
      assert.ok(t.x + t.width <= w && t.y + t.height <= h)
    }
    const last = list.at(-1)
    assert.equal(last.x + last.width, w)
    assert.equal(last.y + last.height, h)
    for (const [key, size] of [
      ['x', 'width'],
      ['y', 'height'],
    ]) {
      const axis = list.filter((t) => t[key === 'x' ? 'y' : 'x'] === 0)
      for (let i = 1; i < axis.length; i++)
        assert.ok(axis[i - 1][key] + axis[i - 1][size] >= axis[i][key] + 192)
    }
  }
  const first = square('old', 100, 100, 70, { edge: true }),
    whole = square('full', 80, 100, 100)
  assert.deepEqual(mergeTiles([[first], [whole]]), [whole])
  const span = mergeTiles([
    [square('a', 100, 50, 800, { edge: true, a: 0 })],
    [square('b', 710, 50, 1000, { edge: true, a: 0 })],
  ])
  assert.equal(span.length, 1)
  assert.equal(span[0].width, 1610)
  assert.deepEqual(bounds({ cx: 10, cy: 10, w: 100, h: 50, a: 0 }, 65, 35), {
    x: 0,
    y: 0,
    width: 60,
    height: 35,
  })
})
test('text detector maps scaled padded map to original coordinates, including the tile offset', () => {
  const data = new Float32Array(256 * 128)
  for (let y = 30; y < 46; y++) data.fill(0.97, y * 256 + 40, y * 256 + 168)
  const [r] = components(
    data,
    256,
    128,
    { x: 120, y: 300, width: 100, height: 50, imageWidth: 640, imageHeight: 500 },
    2,
    { x: 20, y: 18 }
  )
  assert.ok(r.x <= 130 && r.y <= 306)
  assert.ok(r.x + r.width >= 194 && r.y + r.height >= 314)
  assert.ok(Math.abs(r.cy - 310) < 1 && Math.abs(r.cx - 162) < 1)
})
test('adaptive preprocessing handles transparent text and low contrast without changing a solid blank page', () => {
  const src = new png.PNG({ width: 100, height: 32 })
  for (let y = 8; y < 25; y++)
    for (let x = 20; x < 85; x++) src.data.fill(255, (y * 100 + x) * 4, (y * 100 + x + 1) * 4)
  const bytes = png.PNG.sync.write(src)
  const decoded = image.decode(bytes)
  assert.equal(decoded.data[0], 0)
  assert.equal(decoded.data[(10 * 100 + 25) * 4], 255)
  assert.equal(image.exposure(decoded, tiles(100, 32)[0]).invert, true)
  src.data.fill(210)
  for (let i = 3; i < src.data.length; i += 4) src.data[i] = 255
  assert.equal(image.exposure(src, tiles(100, 32)[0]).flat, true)
  src.data.fill(185, 0, 500)
  assert.ok(image.exposure(src, tiles(100, 32)[0]).contrast > 2)
  const invalid = Buffer.from(bytes)
  invalid.writeUInt32BE(30001, 16)
  assert.throws(() => image.decode(invalid), /SIZE/)
  assert.throws(() => image.decode(Buffer.from('test')), /FORMAT/)
})
test('number separation requires both matching glyph count and a physical gap', () => {
  const src = new png.PNG({ width: 100, height: 20 })
  src.data.fill(255)
  for (const x of [5, 17, 29, 57, 69, 81])
    for (let y = 3; y < 18; y++) src.data.fill(0, (y * 100 + x) * 4, (y * 100 + x + 9) * 4)
  const box = { x: 0, y: 0, width: 100, height: 20, text: '123456', a: 0 }
  assert.equal(image.numericSpacing(src, box), '123 456')
  assert.equal(image.numericSpacing(src, { ...box, text: '1234567' }), '1234567')
  assert.equal(image.numericSpacing(src, { ...box, text: 'A123456' }), 'A123456')
})
test('adjacent fragments of an email can be masked together, unrelated rows stay visible', () => {
  const pieces = [
    { ...square('demo@', 1, 8, 65), row: 0 },
    { ...square('example.org', 72, 9, 115), row: 0 },
    { ...square('备注', 460, 9, 60), row: 0 },
    { ...square('其他内容', 10, 68, 80), row: 1 },
  ]
  const [mask] = privateBoxes(pieces, 560, 120)
  assert.deepEqual(mask, { x: 0, y: 3, width: 193, height: 31 })
  assert.equal(pieces[0].text, 'demo@')
  assert.equal(routeCommand('打开图片转文字'), 'screen-text')
  assert.equal(routeCommand('OCR'), 'screen-text')
})
test('recognition cancels running and queued work without delivering stale data', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lt-ocr-'))
  t.after(async () => {
    stopOcr()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const script = join(dir, 'worker.cjs')
  await writeFile(
    script,
    "process.on('message',m=>setTimeout(()=>process.send({result:{boxes:[],text:m.file}}),m.file==='slow'?2000:1))"
  )
  configureOcr(script)
  const controller = new AbortController()
  const first = assert.rejects(recognize('slow', '', 'auto', controller.signal), /取消/)
  const second = recognize('next')
  controller.abort()
  await first
  assert.equal((await second).text, 'next')
  const queue = ['slow', 'waiting'].map((file) => assert.rejects(recognize(file), /取消/))
  stopOcr()
  await Promise.all(queue)
  assert.equal((await recognize('recovered')).text, 'recovered')
})
test('offline worker resolves the bundled model package and returns an empty page without fallback', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'lt-ocr-'))
  t.after(async () => {
    stopOcr()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  configureOcr(fileURLToPath(new URL('../electron/ocr/worker.cjs', import.meta.url)))
  const file = join(dir, 'blank.png')
  const blank = new png.PNG({ width: 144, height: 80 })
  blank.data.fill(255)
  await writeFile(file, png.PNG.sync.write(blank))
  const result = await recognize(file)
  assert.equal(result.engine, 'PP-OCRv6')
  assert.equal(result.text, '')
  assert.deepEqual(result.boxes, [])
})

test('sideways text uses the upright reading order but keeps original rectangles', () => {
  const a = square('A', 10, 5, 21, { height: 120 }),
    b = square('B', 87, 10, 20, { height: 125 })
  const cw = layout.layout([a, b], '', 90)
  const ccw = layout.layout([a, b], '', 270)
  assert.equal(cw.text, 'B\nA')
  assert.equal(ccw.text, 'A\nB')
  assert.equal(cw.boxes[0].x, 87)
  assert.equal(cw.boxes[0].height, 125)
  assert.equal(layout.layout([square('A', 5, 50), square('B', 4, 0)], '', 180).text, 'A\nB')
})
test('decorative icon rows can be suppressed without swallowing a numeric table cell', () => {
  const input = [square('标题', 8, 30)]
  for (const y of [60, 110]) for (const x of [0, 80, 160]) input.push(square('☆', x, y, 20))
  input.push(square('8', 230, 110, 20))
  assert.equal(layout.layout(input).text, '标题\n8')
  assert.equal(layout.layout([square('☆', 10, 30)]).text, '☆')
})

test('positioned text keeps visible spaces while protecting dates and identifier sequences', () => {
  const dict = ['', '年', '2', '月', '1', ' ']
  const codes = [0, 0, 1, 0, 0, 0, 0, 2, 0, 0, 3, 0]
  const width = codes.length * 8
  const tensor = Float32Array.from(codes.flatMap((code) => dict.map((_, i) => +(i === code))))
  const input = new Float32Array(width * 48 * 3).fill(1)
  function ink(x, end) {
    for (let k = 0; k < 3; k++)
      for (let y = 12; y < 37; y++) input.fill(-1, (k * 48 + y) * width + x, (k * 48 + y) * width + end)
  }
  const read = () =>
    layout.decodeText(tensor, codes.length, dict.length, 0, dict, { input, base: 0, width, cw: width }).text
  ink(6, 34)
  ink(52, 69)
  ink(71, 94)
  assert.equal(read(), '年 2月')
  ink(33, 52)
  assert.equal(read(), '年2月')
})
test('ambiguous codes are highlighted for inspection without replacing their text', () => {
  const result = layout.layout([square('001II', 0, 0), square('第-节', 0, 40), square('20260101', 0, 80)])
  assert.equal(result.text, '001II\n第-节\n20260101')
  assert.deepEqual(
    result.boxes.map((b) => b.uncertain),
    [true, true, false]
  )
})

test('region input is validated and decoded from original pixels without altering the source', async (t) => {
  const original = new png.PNG({ width: 48, height: 32 })
  original.data.fill(255)
  for (let y = 10; y < 15; y++) for (let x = 18; x < 26; x++) original.data[(y * 48 + x) * 4] = 83
  const bytes = png.PNG.sync.write(original),
    before = Buffer.from(bytes)
  const rect = { x: 18, y: 10, width: 8, height: 5 }
  const partial = image.decode(bytes, rect)
  assert.equal(partial.width, 8)
  assert.equal(partial.height, 5)
  assert.equal(partial.data.length, 160)
  assert.equal(partial.data[0], 83)
  assert.equal(partial.data.at(-4), 83)
  assert.deepEqual(before, bytes)
  assert.throws(() => image.decode(bytes, { ...rect, y: 30 }), /REGION/)
  const dir = await mkdtemp(join(tmpdir(), 'lt-ocr-'))
  t.after(async () => {
    stopOcr()
    await rm(dir, { recursive: true, force: true, maxRetries: 3 })
  })
  const script = join(dir, 'worker.cjs')
  await writeFile(
    script,
    "process.on('message',m=>process.send({result:{text:'OK',boxes:[{x:2,y:1,width:m.region.width-2,height:3}]}}))"
  )
  configureOcr(script)
  for (const bad of [
    null,
    {},
    { ...rect, x: -1 },
    { ...rect, y: 0.8 },
    { ...rect, width: 31000 },
    { ...rect, height: 1 },
  ])
    await assert.rejects(recognize('mock', '', 'auto', undefined, bad), /选区/)
  const response = await recognize('mock', '', 'fine', undefined, rect)
  assert.deepEqual(response.boxes, [{ x: 20, y: 11, width: 6, height: 3 }])
})
