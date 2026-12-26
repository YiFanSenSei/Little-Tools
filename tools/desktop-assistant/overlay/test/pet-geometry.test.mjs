import test from 'node:test'
import assert from 'node:assert/strict'
import {
  atPosition,
  petSize,
  fitBounds,
  anchorFor,
  restoreAnchor,
  panelBounds,
  movedEnough,
} from '../electron/pet-geometry.mjs'
test('dragging clamps to work area and snaps near edges, including negative monitor coordinates', () => {
  const area = { x: -1920, y: 0, width: 1920, height: 1040 },
    size = { width: 114, height: 114 }
  assert.deepEqual(fitBounds({ x: -1910, y: 934 }, size, area, 20), { x: -1920, y: 926, ...size })
  assert.deepEqual(fitBounds({ x: 100, y: -30 }, size, area), { x: -114, y: 0, ...size })
})
test('position restores proportionally after resolution and monitor changes without going off-screen', () => {
  const size = { width: 114, height: 114 },
    old = { x: 0, y: 0, width: 1920, height: 1040 },
    bounds = { x: 1806, y: 463, ...size }
  const anchor = anchorFor(bounds, old, 1),
    next = { x: -1280, y: -100, width: 1280, height: 680 }
  const restored = restoreAnchor(anchor, size, next)
  assert.equal(restored.x, -114)
  assert.equal(restored.y, 183)
  const oversized = restoreAnchor(anchor, { width: 2000, height: 2000 }, next)
  assert.deepEqual(oversized, { x: -1280, y: -100, width: 1280, height: 680 })
})
test('quick panel flips sides and stays within work area on short displays', () => {
  const area = { x: 0, y: 0, width: 1280, height: 720 },
    size = { width: 364, height: 554 }
  const right = panelBounds({ x: 1166, y: 606, width: 114, height: 114 }, size, area)
  assert.equal(right.x, 790)
  assert.equal(right.y, 166)
  const left = panelBounds({ x: 0, y: 0, width: 114, height: 114 }, size, area)
  assert.equal(left.x, 126)
  assert.equal(left.y, 0)
})
test('fractional display rounding never becomes the next pet size or position anchor', () => {
  const area = { x: -1400, y: -52, width: 1400, height: 900 }
  for (const value of [64, 110, 141, 160, 240]) {
    const size = petSize(value)
    assert.deepEqual(size, { width: value + 24, height: value + 24 })
    let window = { x: -1000, y: 130, ...size }
    for (let i = 0; i < 700; i++) {
      const reported = {
        x: window.x,
        y: window.y,
        width: window.width + (i % 2),
        height: window.height + (i % 3),
      }
      const normalized = atPosition(reported, petSize(value))
      const next = atPosition(
        { x: reported.x + (i % 2 ? 7 : -7), y: reported.y + (i % 2 ? -3 : 3) },
        normalized
      )
      assert.equal(next.width, size.width)
      assert.equal(next.height, size.height)
      window = next
    }
    const snap = fitBounds({ x: -5, y: 120, width: 1600, height: 2020 }, size, area, 20)
    assert.equal(snap.x, -size.width)
    assert.deepEqual(restoreAnchor(anchorFor(snap, area, 2), size, area), snap)
    const buddy = atPosition({ x: -85.6, y: 68.4 }, { x: -100, y: 80, width: 137, height: 137 })
    assert.deepEqual(buddy, { x: -86, y: 68, width: 137, height: 137 })
  }
})
test('small pointer movements stay a click; dragging requires six DIP of movement', () => {
  assert.equal(movedEnough({ x: 0, y: 0 }, { x: 3, y: 4 }), false)
  assert.equal(movedEnough({ x: 0, y: 0 }, { x: 6, y: 0 }), true)
})
