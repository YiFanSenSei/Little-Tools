import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PET_PRESETS } from '../electron/pet-presets.mjs'
import { sheets, frameRect, clipFor, timeline } from '../src/components/portrait-motion.mjs'
import { createPetLife, reactPet, previewPet, petLifeSave } from '../electron/pet-life.mjs'
test('signature action is dispatched by the same interaction controller as petting', () => {
  const life = createPetLife({}, 0)
  assert.ok(reactPet(life, 'signature', 1000))
  assert.equal(life.action, 'signature')
  assert.equal(life.serial, 1)
})
test('choosing a role restarts only its own preview and respects sleep and motion without rewards', () => {
  const life = createPetLife({}, 0)
  reactPet(life, 'hug', 1000)
  const original = petLifeSave(life)
  previewPet(life, true, true, 1150)
  assert.equal(life.action, 'signature')
  assert.equal(life.lastAction, 1000)
  assert.equal(life.serial, 2)
  previewPet(life, false, true, 1200)
  assert.equal(life.action, 'idle')
  previewPet(life, true, false, 1500)
  assert.equal(life.action, 'idle')
  assert.deepEqual(petLifeSave(life), original)
  life.sleeping = true
  previewPet(life, true, true, 2000)
  assert.equal(life.action, 'sleep')
  assert.ok(life.sleeping)
})
const roles = PET_PRESETS.filter(p => p.kind === 'portrait')
test('each bundled portrait includes ten transparent sheets and 120 calibrated frames', () => {
  assert.deepEqual(roles.map(p => p.id).sort(), ['claude', 'gemini', 'gpt'])
  assert.deepEqual(sheets, [
    'idle',
    'dance',
    'rest',
    'special',
    'desk',
    'snow',
    'play',
    'winter-play',
    'stride',
    'winter-stride',
  ])
  for (const role of roles) {
    for (const sheet of sheets) {
      const src = new URL('../src/assets/pets/' + role.folder + '/' + sheet + '.png', import.meta.url)
      const bytes = readFileSync(src)
      assert.equal(bytes.toString('hex', 0, 8), '89504e470d0a1a0a', src.pathname)
      assert.equal(bytes.readUInt32BE(16), 1448, src.pathname)
      assert.equal(bytes.readUInt32BE(20), 1086, src.pathname)
      assert.equal(bytes[25], 6, src.pathname)
    }
    for (let i = 0; i < 120; i++) {
      const [x, y, w, h, dx, dy] = frameRect(role.id, i)
      assert.ok(x >= 0 && y >= 0 && w >= 180 && h >= 200 && x + w <= 1448 && y + h <= 1086)
      assert.ok(Math.max(dx, w - dx) <= 193 && dy <= 365 && h - dy < 13, role.id + ':' + i)
    }
  }
})
test('all 120 poses reachable, includes distinctive action, held, walk, sleep and gesture controls', () => {
  for (const { id } of roles) {
    assert.equal(clipFor(id, { sleeping: true, held: true, motion: false }), 'still')
    assert.equal(clipFor(id, { sleeping: true, held: true }), 'drag')
    assert.equal(clipFor(id, { sleeping: true, phase: 'happy' }), 'sleep')
    assert.equal(clipFor(id, { walking: -1, action: 'wave' }), 'walk')
    assert.equal(clipFor(id, { action: 'constructor' }), 'idle')
    const names = [
      'idle',
      'signature',
      'sleep',
      'pat',
      'rub',
      'hug',
      'feed',
      'play',
      'walk',
      'wave',
      'drag',
      'land',
      'doze',
      'wake',
      'stretch',
      'dance',
      'spin',
      'twirl',
      'leap',
      'float',
      'happy',
      'greet',
      'sit',
      'perch',
      'highfive',
      'clap',
      'heart',
      'peek',
      'found',
      'toss',
      'caught',
      'skip',
    ]
    const shown = new Set()
    for (const clothes of ['base', 'snow'])
      for (const action of names)
        for (const gaze of [-1, 0, 1]) {
          const { frames, loop } = timeline(id, clipFor(id, { action }), gaze, { clothes })
          for (const [cel, ms] of frames) {
            assert.ok(cel >= 0 && cel < 120 && Number.isInteger(cel) && ms > 0)
            assert.equal((cel >= 60 && cel < 72) || (cel >= 84 && cel < 96) || cel >= 108, clothes === 'snow')
            shown.add(cel)
          }
          assert.ok(loop < frames.length && loop >= -1)
          if (loop < 0) assert.ok(frames.reduce((total, pair) => total + pair[1], 0) <= 2200)
        }
    assert.equal(shown.size, 120)
  }
})
