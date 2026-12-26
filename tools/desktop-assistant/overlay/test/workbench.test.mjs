import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile, mkdir, readdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  nativeNames,
  transferMode,
  captureGroups,
  suggestCategory,
  checkSelection,
  routeCommand,
} from '../electron/workspace.mjs'
import { advance, freshFocus, localDay, weekKeys, restoreFocus } from '../electron/focus.mjs'
import {
  periodSeconds,
  lineFor,
  workResponse,
  restingPose,
  costume,
  companionRole,
  buddySpot,
} from '../electron/pet-traits.mjs'
import { habits } from '../electron/companion.mjs'
import { colorText, matte, brush } from '../electron/pixel-tools.mjs'
import { sampleRows, alignRows, validRect } from '../electron/scroll-match.mjs'
import { mediaArgs, detectOutput } from '../electron/media-rules.mjs'
import { installLanguage, removeLanguage, checkLanguages, loadLanguage } from '../electron/languages.mjs'
const scratch = async t => {
  const root = await mkdtemp(join(tmpdir(), 'assistant10-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return root
}
test('ordered groups survive a restart, deletion and restoration without leaking raw images or OCR', async t => {
  const root = await scratch(t),
    ids = [randomUUID(), randomUUID(), randomUUID()]
  const available = new Set(ids)
  const run = captureGroups(root, () => available)
  const [first] = await run('save', { ids, title: ' 第一组 ' })
  assert.equal(first.title, '第一组')
  await assert.rejects(run('save', { ids, title: first.title }))
  await Promise.all([
    run('rename', { key: first.key, title: '资料' }),
    run('replace', { key: first.key, ids: ids.slice().reverse() }),
  ])
  available.delete(ids[1])
  const again = captureGroups(root, () => available)
  const [group] = await again('list')
  assert.equal(group.title, '资料')
  assert.deepEqual(group.ids, [ids[2], ids[0]])
  assert.deepEqual(group.missing, [2])
  available.add(ids[1])
  assert.deepEqual((await again('list'))[0].ids, ids.slice().reverse())
  const path = join(root, 'capture-groups.json')
  assert.deepEqual(Object.keys(JSON.parse(await readFile(path, 'utf8'))[0]).sort(), [
    'ids',
    'key',
    'time',
    'title',
  ])
  assert.deepEqual(await again('delete', { key: first.key }), [])
  await writeFile(path, 'broken')
  await assert.rejects(run('save', { ids, title: '测试' }))
  assert.equal(await readFile(path, 'utf8'), 'broken')
  assert.throws(() => checkSelection([ids[0], ids[0]], available))
})
test('typed destinations and selection limits', () => {
  assert.equal(Object.keys(nativeNames).length, 8)
  assert.equal(routeCommand('打开取色'), 'color-pick')
  assert.equal(routeCommand('打开屏幕翻译'), 'screen-text')
  const image = { name: 'demo.png', size: 130 },
    pdf = { name: 'demo.PDF', size: 150 }
  assert.equal(transferMode('pdf-kit', [pdf]), 'documents')
  assert.equal(transferMode('pdf-kit', [image, image]), 'images')
  assert.equal(transferMode('lan-drop', [image, pdf]), 'pending')
  assert.equal(transferMode('file-shelf', [image, pdf]), 'reference')
  assert.throws(() => transferMode('pdf-kit', [pdf, image]))
  assert.throws(() => transferMode('cutout', [image, image]))
  assert.throws(() => transferMode('image-studio', [pdf]))
  assert.throws(() => transferMode('media-lab', [{ name: 'a.exe', size: 1 }]))
  assert.throws(() => transferMode('media-lab', [{ name: 'a.mp4', size: 181 * 1024 ** 2 }]))
  assert.throws(() => transferMode('lan-drop', [{ name: 'huge.png', size: 151 * 1024 ** 2 }]))
  assert.throws(() => transferMode('not-allowed', [image]))
})
test('classification scores independent cues and abstains when unsure', () => {
  for (const [s, expected] of [
    ['const translate = async (v) => { return v; }', '代码'],
    ['昨天 15:28 我: 收到，消息已读', '聊天记录'],
    ['合计 单价 数量\n1 10 2400', '表格'],
    ['https://github.com 首页 搜索 注册', '网页'],
    ['第 1 章 摘要 作者 合同 有效期', '文档'],
    ['单价', ''],
    ['', ''],
  ])
    assert.equal(suggestCategory(s).label, expected)
})
test('the focus clock pauses, counts a session exactly once and survives sleep', () => {
  const at = Date.UTC(2026, 4, 2, 10),
    start = advance(freshFocus(), 'start', at).next
  const paused = advance(start, 'pause', at + 12000).next
  assert.equal(paused.left, 25 * 60000 - 12000)
  const resumed = advance(restoreFocus(JSON.parse(JSON.stringify(paused))), 'start', at + 50000).next
  const done = advance(resumed, 'status', at + 3 * 86400000)
  assert.equal(done.ended, 'work')
  assert.equal(done.next.phase, 'rest')
  assert.deepEqual(done.next.days[localDay(resumed.deadline)], { count: 1, minutes: 25 })
  const later = advance(done.next, 'status', at + 5 * 86400000)
  assert.deepEqual(later.next, done.next)
  assert.equal(weekKeys(at).length, 7)
  assert.equal(advance(later.next, 'skip', at).next.phase, 'work')
  assert.throws(() => advance(start, 'set', at, { work: 50, rest: 10 }))
  assert.throws(() => advance(done.next, 'set', at, { work: -2, rest: 45 }))
  assert.throws(() => restoreFocus({}))
})
test('personalities, desk and window poses, holiday opt-in and bounded companion placement', () => {
  assert.ok(
    periodSeconds('gpt') > periodSeconds('claude') && periodSeconds('claude') > periodSeconds('gemini')
  )
  assert.notEqual(lineFor('claude', 'pat', 0, ''), lineFor('gpt', 'pat', 0, ''))
  for (const [name, event] of [
    ['gpt', 'done'],
    ['claude', 'report'],
    ['gemini', 'star'],
  ])
    assert.equal(workResponse(name, event).action, 'signature')
  assert.equal(companionRole('gpt', 'gpt'), '')
  assert.equal(companionRole('claude', 'gpt'), 'gpt')
  assert.equal(costume('auto', true, new Date(2026, 11, 25)), 'snow')
  assert.equal(costume('auto', false, new Date(2026, 11, 25)), 'base')
  const area = { x: -1800, y: 0, width: 1800, height: 1080 },
    box = { x: -200, y: 880, width: 200, height: 200 }
  assert.equal(restingPose('dock', box, area), 'sit')
  assert.equal(
    restingPose('perch', { ...box, y: 509 }, area, { x: -900, y: 700, width: 800, height: 180 }),
    'perch'
  )
  assert.ok(buddySpot(box, area).x + 173 <= box.x)
  assert.equal(habits().buddy, '')
  assert.equal(habits({ clothes: 'other', powerSave: 'false' }).powerSave, true)
})
test('color output and connected background removal preserve an enclosed white mark and source alpha', () => {
  const w = 11,
    src = new Uint8ClampedArray(w * w * 4).fill(255)
  for (let y = 2; y < 9; y++) for (let x = 2; x < 9; x++) src.set([0, 15, 26, 230], (w * y + x) * 4)
  src.set([255, 255, 255, 245], (w * 5 + 5) * 4)
  const mask = matte(src, w, w, 24, 7)
  assert.equal(mask[0], 0)
  assert.equal(mask[26], 230)
  assert.equal(mask[60], 245)
  brush(mask, src, w, w, 5, 5, 1, false)
  assert.equal(mask[60], 0)
  brush(mask, src, w, w, 5, 5, 1, true)
  assert.equal(mask[60], 245)
  assert.equal(matte(src, w, w, 10, 0, { x: 5, y: 5 })[60], 0)
  assert.deepEqual(colorText(2, 12, 170), { hex: '#020CAA', rgb: 'rgb(2, 12, 170)' })
})
function page(start, w = 240, h = 430, fixed = true, blank = false) {
  const data = new Uint8ClampedArray(w * h * 4).fill(255)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const n = fixed && (y < 31 || y >= h - 24) ? y - 1830 : y + start
      const ink = blank
        ? 245
        : n % 23 < 14 && x % 16 < 11 && x < 50 + ((n * 7127 + 71233) % 173)
          ? (x * 3 + n * 17) % 220
          : 235
      data.set([ink, ink, ink, 255], 4 * (y * w + x))
    }
  return sampleRows(data, w, h)
}
test('long capture aligns fixed headers and footers with no repeated or missing rows', () => {
  for (const shift of [3, 12, 48, 105, 164, 252]) {
    const test = alignRows(page(0), page(shift))
    assert.equal(test.status, 'ok', 'shift ' + shift)
    assert.equal(test.shift, shift)
    assert.ok(test.seam > 31 && test.seam + shift < 406)
  }
  assert.equal(alignRows(page(0), page(0)).status, 'same')
  assert.equal(alignRows(page(0), page(0, 238)).status, 'size')
  assert.equal(alignRows(page(0), page(7000)).status, 'uncertain')
  assert.ok(validRect({ x: 0, y: 0, width: 150, height: 179 }, { width: 600, height: 200 }, 'long'))
  assert.equal(
    validRect({ x: 10, y: 0, width: 600, height: 179 }, { width: 600, height: 200 }, 'long'),
    false
  )
})
test('format conversion only generates encoder arguments from the selected extension', () => {
  const args = mediaArgs('C:/not-a-real-path/alpha.mp4', 'webm')
  assert.equal(args.source, 'input.mp4')
  assert.ok(!args.args.join(' ').includes('alpha'))
  assert.equal(args.output, 'output.webm')
  assert.throws(() => mediaArgs('a.flac', 'mp4'))
  assert.ok(detectOutput(Buffer.from('RIFF....WAVE'), 'wav'))
  assert.equal(detectOutput(Buffer.alloc(10), 'wav'), false)
})
test('translation packs reject invalid bytes and keep the remaining profile intact', async t => {
  const root = await scratch(t)
  await assert.rejects(loadLanguage(root, 'en-zh'))
  const dir = join(root, 'translation-v1', 'en-zh')
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'other.txt'), 'untouched')
  await assert.rejects(
    installLanguage(root, 'en-zh', {
      fetchFile: async url => {
        assert.equal(new URL(url).hostname, 'firefox-settings-attachments.cdn.mozilla.net')
        return new Response(new Uint8Array(772004))
      },
    }),
    /校验/
  )
  assert.equal((await checkLanguages(root))['en-zh'].ready, false)
  await removeLanguage(root, 'en-zh')
  assert.deepEqual(await readdir(dir), ['other.txt'])
})

test('language transfer retries a refused or mismatched range without accepting wrong bytes', async () => {
  const { fetchPart } = await import('../electron/languages.mjs')
  const address = 'https://example.test/model'
  const signal = new AbortController().signal
  let calls = 0
  const refused = async () => {
    calls++
    return new Response(null, { status: 406 })
  }
  const wrong = async () => {
    calls++
    return new Response('123', { status: 206, headers: { 'Content-Range': 'bytes 0-2/9' } })
  }
  const correct = async (url, options) => {
    calls++
    assert.equal(url, address)
    assert.equal(options.headers.Range, 'bytes=3-5')
    assert.equal(options.redirect, 'error')
    assert.equal(options.credentials, 'omit')
    return new Response('456', { status: 206, headers: { 'Content-Range': 'bytes 3-5/9' } })
  }
  const result = await fetchPart(address, 3, 5, 9, signal, [refused, wrong, correct])
  assert.equal(await result.text(), '456')
  assert.equal(calls, 3)
  await assert.rejects(fetchPart(address, 3, 5, 9, signal, [async () => new Response('123456789')]), /分片/)
  const cancel = new AbortController()
  const cancelFirst = async () => {
    cancel.abort()
    throw Error('stopped')
  }
  await assert.rejects(fetchPart(address, 3, 5, 9, cancel.signal, [cancelFirst, correct]), {
    name: 'AbortError',
  })
  assert.equal(calls, 3)
  const fail = async () => {
    throw Error('transport unavailable')
  }
  assert.equal(await (await fetchPart(address, 3, 5, 9, signal, [fail, correct])).text(), '456')
})
