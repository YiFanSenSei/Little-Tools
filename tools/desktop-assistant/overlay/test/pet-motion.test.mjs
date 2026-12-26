import test from 'node:test'
import assert from 'node:assert/strict'
import { frameLoop, refreshRate, route } from '../electron/pet-clock.mjs'
import { habits, growth } from '../electron/companion.mjs'
import {
  createPetLife,
  petLifeSave,
  reactPet,
  stopRound,
  previewPet,
  peekWindows,
} from '../electron/pet-life.mjs'
import { animationFor } from '../electron/pet-presets.mjs'
import {
  compileTrack,
  sampleTrack,
  presentationClock,
  bodyAt,
  ballAt,
  serveBall,
} from '../src/components/pet-timing.mjs'
import { timeline } from '../src/components/portrait-motion.mjs'

test('display refresh is a ceiling, user rates survive round trips and bad prefs are ignored', () => {
  for (const rate of [240, 120, 60, 30]) assert.equal(habits(habits({ frameRate: rate })).frameRate, rate)
  for (const bad of [0, -1, '30', null, Infinity, 2500])
    assert.equal(habits({ frameRate: bad }).frameRate, 240)
  assert.equal(refreshRate(240, 165), 165)
  assert.equal(refreshRate(240, 360), 240)
  assert.equal(refreshRate(120, 59.94), 59.94)
  assert.equal(refreshRate(120, 144), 120)
  assert.equal(refreshRate(60, 165), 60)
  assert.equal(refreshRate(30, 0), 30)
  assert.equal(refreshRate(120, 0), 60)
  assert.equal(refreshRate(120, Infinity), 60)
})

test('deadline scheduler corrects rounding, skips stalls and leaves no pending tasks', () => {
  for (const hz of [30, 60, 120]) {
    let time = 0,
      timer
    const calls = []
    const stop = frameLoop(
      hz,
      t => {
        calls.push(t)
        if (t >= 1000) stop()
        time += 2
      },
      {
        now: () => time,
        set: (fn, ms) => (timer = { fn, at: time + ms }),
        clear: id => {
          if (timer === id) timer = undefined
        },
      }
    )
    for (let i = 0; timer && i < 200; i++) {
      const { at, fn } = timer
      timer = undefined
      time = at
      if (i === 4) time += 200
      fn()
    }
    assert.equal(timer, undefined)
    assert.ok(Math.abs(calls.length - 0.8 * hz) <= 1)
    assert.ok(Math.abs(calls.at(-1) - 1000) <= 1)
    assert.ok(calls.every((t, i) => !i || t - calls[i - 1] > 1000 / hz - 1.1))
  }
})

test('route uses a monotone glide, no duplicate integer position calls, exact landing after lost frame', () => {
  const move = route({ x: -200, y: 400 }, { x: -180, y: 400 }, 1000, 18)
  const positions = []
  for (let t = 0; t < 640; t += 5)
    assert.equal(
      move(t, (x, y) => positions.push([x, y])),
      false
    )
  assert.ok(move(2300, (x, y) => positions.push([x, y])))
  assert.deepEqual(positions.at(-1), [-180, 400])
  assert.ok(positions.some(([, y]) => y === 382))
  assert.ok(
    positions.every(
      ([x, y], i) =>
        i === 0 || (x >= positions[i - 1][0] && (x !== positions[i - 1][0] || y !== positions[i - 1][1]))
    )
  )
})

test('renderer cadence follows monotonic time at integer, fractional and high refresh', () => {
  for (const screen of [30, 59.94, 60, 75, 90, 120, 144, 165, 240])
    for (const limit of [30, 60, 120, 240]) {
      const paint = presentationClock(limit)
      let count = 0
      for (let i = 0; i < screen * 3; i++) if (paint((i * 1000) / screen)) count++
      assert.ok(
        Math.abs(count - Math.min(screen, limit) * 3) <= 1.1,
        JSON.stringify({ screen, limit, count })
      )
    }
  const clock = presentationClock(60)
  assert.ok(clock(0))
  assert.ok(clock(3211))
  assert.ok(!clock(3212))
})

test('timeline skips delayed images, respects sleep intro and never loops single poses', () => {
  const loop = compileTrack(timeline('gpt', 'walk'))
  const cold = compileTrack(timeline('gpt', 'walk', 0, { clothes: 'snow' }))
  assert.equal(loop.duration, 600)
  for (let i = 0; i < 12; i++) {
    assert.equal(sampleTrack(loop, 60000 + 50 * i).cel, 96 + i)
    assert.equal(sampleTrack(cold, 60000 + 50 * i).cel, 108 + i)
  }
  const sleep = compileTrack(timeline('gpt', 'sleep'))
  assert.equal(sampleTrack(sleep, 0).cel, 24)
  for (let t = 1500; t < 100000; t += 731) assert.ok([26, 27].includes(sampleTrack(sleep, t).cel))
  const heart = compileTrack(timeline('gpt', 'heart'))
  assert.equal(sampleTrack(heart, heart.duration + 5, loop).cel, 96)
  assert.deepEqual(sampleTrack(compileTrack(timeline('gpt', 'still')), 7000), { cel: 0, wait: Infinity })
})

test('motion is finite, bounded and display independent with no active idle loop', () => {
  for (const clip of [
    'walk',
    'leap',
    'found',
    'drag',
    'play',
    'land',
    'toss',
    'heart',
    'peek',
    'clap',
    'highfive',
    'skip',
    'pat',
    'signature',
    'feed',
    'float',
    'wake',
  ]) {
    for (let t = 0; t < 5000; t += 17) {
      const [x, y, a] = bodyAt(clip, t, 'gpt', 5)
      assert.ok(Math.abs(x) <= 3 && Math.abs(y) < 6 && Math.abs(a) < 12, clip)
    }
  }
  assert.equal(bodyAt('idle', 2000, 'gemini'), null)
  assert.equal(bodyAt('leap', 0, 'gpt')[1], 0)
  assert.ok(bodyAt('leap', 322, 'gpt')[1] < -5)
  assert.ok(Math.abs(bodyAt('land', 1060, 'gpt')[1]) < 0.02)
})

test('rounds only accept a timely matching reply once, with no saved invitation or repeated rewards', () => {
  for (const [invite, reply, ms] of [
    ['highfive', 'clap', 252],
    ['peek', 'found', 900],
    ['toss', 'caught', 1500],
  ]) {
    const life = createPetLife({}, 0),
      initial = petLifeSave(life)
    assert.ok(reactPet(life, invite, 1000))
    const ticket = life.serial
    assert.deepEqual(petLifeSave(life), initial)
    assert.equal(createPetLife(petLifeSave(life)).until, 0)
    assert.ok(!reactPet(life, 'clap', 1020, ticket))
    assert.ok(!reactPet(life, reply, 1000 + ms, ticket - 1))
    assert.ok(!reactPet(life, reply, 1000 + ms))
    assert.ok(reactPet(life, reply, 1000 + ms, ticket))
    assert.equal(life.until, 0)
    assert.ok(!reactPet(life, reply, 2000 + ms, ticket))
    assert.equal(life.affection, initial.affection + 2)
    assert.equal(growth(null, life, reply).points, 2)
    assert.equal(growth(null, life, invite).points, 0)
  }
})

test('timeout, hide, drag, changing role or sleeping cancel rounds; a covered face cannot be found', () => {
  const life = createPetLife({}, 0)
  reactPet(life, 'highfive', 1000)
  assert.equal(reactPet(life, 'clap', life.until, life.serial), false)
  assert.equal(stopRound(life), true)
  assert.equal(stopRound(life), false)
  reactPet(life, 'peek', 8000)
  assert.equal(reactPet(life, 'found', 9500, life.serial), false)
  assert.ok(reactPet(life, 'found', 9980, life.serial))
  reactPet(life, 'highfive', 11000)
  previewPet(life, true, true, 11100)
  assert.ok(!life.until)
  reactPet(life, 'peek', 12000)
  reactPet(life, 'land', 12060)
  assert.equal(life.action, 'land')
  assert.equal(life.until, 0)
  reactPet(life, 'toss', 14000)
  assert.ok(reactPet(life, 'miss', 15800, life.serial))
  assert.equal(life.affection, 22)
  reactPet(life, 'peek', 16000)
  reactPet(life, 'sleep', 16020)
  assert.equal(life.sleeping, true)
  assert.ok(!life.until)
  assert.ok(!reactPet(life, 'found', 16780, life.serial))
})

test('repositioning preserves sleep, allows immediate play and never resets the last reward cooldown', () => {
  const life = createPetLife({}, 0)
  assert.ok(reactPet(life, 'land', 1000))
  assert.ok(reactPet(life, 'heart', 1050))
  assert.ok(reactPet(life, 'land', 1250))
  assert.equal(reactPet(life, 'heart', 1300), false)
  assert.equal(life.affection, 21)
  assert.ok(reactPet(life, 'sleep', 2500))
  const saved = { ...life }
  assert.equal(reactPet(life, 'land', 4000), false)
  assert.deepEqual(life, saved)
})

test('the star is available exactly while the repeated peeking drawing is on screen', () => {
  const peek = compileTrack(timeline('gemini', 'peek'))
  const snow = compileTrack(timeline('claude', 'peek', 0, { clothes: 'snow' }))
  for (let t = 0; t < 5350; t += 5) {
    const hit = peekWindows.some(([start, end]) => t >= start && t < end)
    assert.equal(hit, sampleTrack(peek, t).cel === 82)
    assert.equal(hit, sampleTrack(snow, t).cel === 94)
  }
})

test('ball is continuous on contact; targets stay reachable even when hit near the apex', () => {
  let ball = serveBall()
  for (let n = 0; n < 5; n++) {
    const when = ball.t + ball.duration * 0.42
    const point = ballAt(ball, when)
    assert.ok(point.x >= 20 && point.x <= 80 && point.y >= 15 && point.y <= 83)
    assert.equal(ballAt(ball, ball.t + ball.duration).ended, true)
    ball = serveBall(when, point.x, point.y, n + 1)
    const next = ballAt(ball, when)
    assert.equal(point.x, next.x)
    assert.ok(Math.abs(next.y - point.y) < 0.001)
  }
})
test('video and pixel presets only route to existing matching clips', () => {
  assert.equal(animationFor('shenshen', { action: 'highfive' }), 'wave')
  assert.equal(animationFor('shenshen', { action: 'clap' }), 'happy')
  assert.equal(animationFor('fox', { action: 'peek' }), 'lie')
  assert.equal(animationFor('duck', { action: 'toss' }), 'with_ball')
  assert.equal(animationFor('crab', { action: 'heart', motion: false }), 'idle')
})
