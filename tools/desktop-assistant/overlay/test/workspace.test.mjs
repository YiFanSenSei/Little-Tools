import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readFile, writeFile, rm, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { makeBasket, makeTextIndex, normalizeLabels } from '../electron/library-kit.mjs'
import { growth, habits, planMove, fullScreen, reply, traceHead } from '../electron/companion.mjs'
import { createPetLife, reactPet } from '../electron/pet-life.mjs'
import { seam, privateBoxes } from '../src/components/composition.mjs'
const files = () => [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
test('ordered temporary basket releases shortcuts on completion, failure and changes', async () => {
  const rows = files(),
    copied = [],
    keys = []
  const b = makeBasket({
    records: () => rows,
    copy: async id => copied.push(id),
    notify() {},
    shortcut: flag => {
      keys.push(flag)
      return true
    },
  })
  assert.throws(() => b.set(['a', 'a']))
  assert.throws(() => b.set(['nope']))
  b.set(['b', 'a'])
  assert.equal((await b.advance(true)).active, true)
  assert.equal((await b.advance()).active, false)
  assert.deepEqual(keys, [true, false])
  assert.deepEqual(copied, ['b', 'a'])
  await b.advance(true)
  rows[0].deletedAt = 1
  b.prune()
  assert.equal(b.state().active, false)
  assert.deepEqual(b.state().ids, ['b'])
  const conflict = makeBasket({
    records: files,
    copy: async () => {
      throw Error()
    },
    notify() {},
    shortcut: () => false,
  })
  conflict.set(['b', 'c'])
  assert.match((await conflict.advance(true)).message, /未能复制/)
  assert.equal(conflict.state().cursor, 0)
})
test('labels are bounded and deduplicated', () => {
  assert.deepEqual(normalizeLabels({ folder: '  参考 ', tags: ['foo', 'foo', 'bar', 2, null] }), {
    folder: '参考',
    tags: ['foo', 'bar'],
  })
  assert.equal(normalizeLabels({ folder: 'z'.repeat(300) }).folder.length, 32)
})
test('only chosen images are indexed and trash, pauses and deletion remove private results', async t => {
  await mkdir('data/tests', { recursive: true })
  const dir = await mkdtemp(join('data/tests', 'index-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const rows = files()
  let paused = false
  const options = {
    records: () => rows,
    paused: () => paused,
    notify() {},
    recognize: async id => {
      if (id === 'b') throw Error('image unavailable')
      return { text: 'A B C\n' + id }
    },
  }
  const index = makeTextIndex(dir, options)
  await index.load()
  await index.build(['a', 'b', 'a'])
  assert.equal(index.status().failed, 1)
  assert.deepEqual(index.search('a bcA'), ['a'])
  assert.deepEqual(index.search('ＡＢＣａ'), ['a'])
  const reload = makeTextIndex(dir, options)
  await reload.load()
  assert.deepEqual(reload.search('abc'), ['a'])
  rows[0].deletedAt = 1
  await reload.prune()
  assert.deepEqual(reload.search('abc'), [])
  assert.deepEqual(await readdir(dir), [])
  paused = true
  await assert.rejects(reload.build(['c']))
  paused = false
  const pending = makeTextIndex(dir, {
    ...options,
    recognize: (_id, signal) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('cancelled')), { once: true })
    }),
  })
  const job = pending.build(['c'])
  pending.stop()
  await job
  assert.equal(pending.status().running, false)
  assert.equal(pending.status().failed, 0)
  assert.equal(pending.status().done, 0)
  const slow = makeTextIndex(dir, {
    ...options,
    recognize: async () => {
      await slow.clear()
      return { text: 'secret' }
    },
  })
  await slow.build(['c'])
  assert.deepEqual(await readdir(dir), [])
  await writeFile(join(dir, 'search-text.json'), 'partial')
  await slow.load()
  assert.match(slow.status().message, /重建/)
  await slow.clear()
  await assert.rejects(readFile(join(dir, 'search-text.json')))
})
test('overlap requires distinct matches, ambiguous blank and repeating rows are retained', () => {
  const pic = Uint8Array.from({ length: 64 * 270 }, (_, i) => Math.floor((Math.sin(i * 17) + 1) * 123))
  assert.equal(seam(pic.slice(0, 64 * 170), pic.slice(64 * 110)), 60)
  assert.equal(seam(new Uint8Array(10240), new Uint8Array(10240)), 0)
  const lines = Uint8Array.from({ length: 10240 }, (_, i) => (i % 64) * 4)
  assert.equal(seam(lines, lines), 0)
})
test('privacy suggestions cover entire OCR rows and stay in bounds', () => {
  const boxes = [
    '小助手',
    'a.b@sample.invalid',
    '１３８ ００００ ００００',
    '验证码 123456',
    'API_KEY=sample',
  ].map(text => ({ x: 0, y: 3, width: 99, height: 55, text }))
  const found = privateBoxes(boxes, 100, 50)
  assert.equal(found.length, 4)
  assert.deepEqual(found[0], { x: 0, y: 0, width: 100, height: 50 })
})
test('growth is bounded, mood follows energy and day rolls over locally', () => {
  const life = createPetLife(),
    today = new Date(2025, 0, 1)
  let stats = growth(null, life, 'hug', today)
  assert.equal(stats.level, 1)
  for (let i = 0; i < 20; i++) stats = growth(stats, life, 'play', today)
  assert.equal(stats.today, 12)
  assert.equal(stats.level, 3)
  assert.equal(growth(stats, life, 'rub', new Date(2025, 0, 2)).points, 14)
  assert.ok(reactPet(life, 'rub'))
  assert.equal(life.action, 'rub')
  assert.equal(growth(stats, { ...life, sleeping: true }).mood, '熟睡')
})
test('head strokes require a deliberate back and forth drag, never hovering', () => {
  const trace = { head: true, last: 0, direction: 0, turns: 0 }
  for (const dx of [10, -10, 10]) assert.equal(traceHead(trace, dx, 0), false)
  assert.equal(traceHead(trace, -10, 1), true)
  assert.equal(traceHead(trace, 80, 1), false)
  assert.equal(traceHead({ ...trace, head: false }, 12, 12), false)
})
test('walking stays in multi-display bounds and leaves clicks alone', () => {
  const area = { x: -1500, y: 50, width: 1500, height: 750 },
    pet = { x: -1480, y: 70, width: 100, height: 100 }
  const data = { pet, area, cursor: { x: 300, y: 120 }, avoid: true, mode: 'roam', random: () => 0 }
  assert.deepEqual(planMove(data), { x: -1500, y: 50 })
  assert.equal(planMove({ ...data, cursor: { x: -1450, y: 100 } }), null)
  assert.equal(planMove({ ...data, mode: 'dock' }).y, 700)
  assert.equal(
    planMove({ ...data, mode: 'perch', foreground: { x: -1200, y: 300, width: 769, height: 200 } }).y,
    209
  )
  assert.equal(fullScreen({ ...area, width: 1000 }, area), false)
  assert.equal(fullScreen(area, area), true)
})
test('models default off, fixed loopback with no redirects and no screenshot context', async () => {
  assert.equal(habits().linked, false)
  assert.equal(habits({ model: 'x:cloud' }).model, '')
  await assert.rejects(reply('hello', ''))
  const answer = await reply('hello', 'local:4b', async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:11434/api/chat')
    assert.equal(options.redirect, 'error')
    const body = JSON.parse(options.body)
    assert.equal(body.messages.length, 2)
    assert.deepEqual(body.messages[1], { role: 'user', content: 'hello' })
    return { ok: true, json: async () => ({ message: { content: '截图' } }) }
  })
  assert.equal(answer, '截图')
})
