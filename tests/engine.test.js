import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fuseDepth } from '../src/depth-fusion.js'
import { edits, frame, History, selectObject, snap } from '../src/edits.js'
import { radius, defaults, packPrediction } from '../src/optical.js'
import { tileRegions } from '../src/precision.js'
import { sample, smartFocus } from '../src/math.js'

test('fusion is invariant to positive affine scaling, distrusts disagreement and handles invalid pixels', () => {
  const a = Float32Array.from({ length: 128 }, (_, i) => i)
  const b = a.map((x) => 7 + 3 * x)
  assert.ok(fuseDepth([a, b]).confidence.every((value) => value === 1))
  b[80] = 0
  b[42] = NaN
  const { depth, confidence } = fuseDepth([a, b])
  assert.ok(confidence[37] > 0.95 && confidence[80] < 0.3)
  assert.equal(confidence[42], 0)
  assert.ok(depth.every(Number.isFinite))
  assert.throws(() => fuseDepth([a, b.slice(1)]))
  assert.throws(() => fuseDepth([]))
})
test('prediction packing keeps 16-bit inverse depth and a separate confidence channel', () => {
  const [hi, lo, c] = packPrediction({ depth: [0.703], confidence: [0.1] })
  assert.ok(Math.abs((hi * 256 + lo) / 65535 - 0.703) < 0.00002)
  assert.equal(c, 26)
})
test('lens radius follows f-number, nearest plane, focus tolerance, sensor size and distance', () => {
  const s = { ...defaults, width: 0, focus: 0.5 }
  assert.equal(radius(0.5, s, 2000), 0)
  assert.equal(radius(0.2, { ...s, extra: [0.2] }, 2000), 0)
  assert.equal(radius(0.51, { ...s, width: 2 }, 2000), 0)
  assert.ok(Math.abs(radius(0.8, s, 2000) - radius(0.8, { ...s, aperture: 3.6 }, 2000) * 2) < 1e-6)
  assert.ok(radius(0.8, s, 2000) > radius(0.8, { ...s, subjectDistance: 10 }, 2000))
  assert.ok(radius(0.25, s, 2000) > radius(0.25, s, 1000))
})
test('undo and redo restore lens settings and immutable layers, new edits discard redo', () => {
  const h = new History({ ...defaults, layers: [] })
  h.commit({ ...h.value, blur: 17 })
  h.commit({ ...h.value, layers: [{ kind: 'portrait' }] })
  h.undo()
  assert.equal(h.value.layers.length, 0)
  h.redo()
  assert.equal(h.value.layers.length, 1)
  h.undo()
  h.undo()
  assert.equal(h.value.blur, defaults.blur)
  h.commit({ ...h.value, shape: 3 })
  h.redo()
  assert.equal(h.value.shape, 3)
  assert.equal(h.future.length, 0)
})
const image = (width, height) => ({ width, height, data: new Uint8Array(width * height * 4) })
test('a one-pixel depth edit aligns with the exact same pixel on an odd export tile', () => {
  const stroke = { kind: 'depth', points: [[0.5, 0.5]], radius: 0.5, feather: 0, value: 0.7 }
  const full = edits([stroke], frame(101, 21), image(101, 21))
  const detail = edits([stroke], frame(101, 21, 47, 8, 9, 7), image(9, 7))
  assert.equal(full.filter((x, i) => i % 4 === 1 && x).length, 1)
  assert.deepEqual(
    detail.slice((2 * 9 + 3) * 4, (2 * 9 + 4) * 4),
    full.slice((10 * 101 + 50) * 4, (10 * 101 + 51) * 4),
  )
  assert.equal(detail[(2 * 9 + 3) * 4 + 1], 255)
})
test('edge protection, object selection and lasso snapping respect a hard colour edge', () => {
  const im = image(20, 20)
  for (let i = 0; i < 400; i++) if (i % 20 >= 10) im.data.fill(255, i * 4, i * 4 + 3)
  const layer = { kind: 'protect', points: [[0.45, 0.45]], radius: 7, feather: 0, edge: true }
  const data = edits([layer], frame(20, 20), im)
  assert.equal(data[(9 * 20 + 8) * 4 + 2], 255)
  assert.equal(data[(9 * 20 + 11) * 4 + 2], 0)
  const selection = selectObject(im, new Float32Array(448 * 448), [0.1, 0.5], 0.5)
  assert.equal(selection.map.filter((v) => v).length, 200)
  assert.ok(snap([[0.35, 0.4]], im, 4)[0][0] > 0.4)
})
test('live depth edits on a cached matte match the final layer stack and leave the base intact', () => {
  const photo = image(42, 29),
    area = frame(42, 29)
  const matte = { kind: 'portrait', map: new Float32Array([1, 0, 0.5, 0.8]), width: 2, height: 2 }
  const stroke = {
    kind: 'blur',
    points: [
      [0.5, 0.45],
      [0.4, 0.2],
    ],
    radius: 6,
    feather: 0.4,
    value: 0,
  }
  const base = edits([matte], area, photo)
  const preview = edits([stroke], area, photo, base)
  assert.deepEqual(preview, edits([matte, stroke], area, photo))
  assert.deepEqual(base, edits([matte], area, photo))
  assert.notDeepEqual(base, preview)
})
test('tiles cover 50 and 108 MP exactly once, including partial edges', () => {
  for (const [w, h] of [
    [8192, 6144],
    [12000, 9000],
    [1373, 419],
  ]) {
    let pixels = 0
    for (const t of tileRegions(w, h, 512, 247)) {
      assert.ok(t.left >= 0 && t.top >= 0 && t.left + t.width <= w && t.top + t.height <= h)
      assert.equal(t.left, Math.max(0, t.x - 247))
      assert.equal(t.top, Math.max(0, t.y - 247))
      pixels += t.w * t.h
    }
    assert.equal(pixels, w * h)
  }
})
test('depth sampling clamps corners and smart focus uses central pixels', () => {
  assert.equal(sample([0, 1, 2, 3], 2, 2, 0, 0), 0)
  assert.equal(sample([0, 1, 2, 3], 2, 2, 1, 1), 3)
  assert.equal(sample([0, 1, 2, 3], 2, 2, 0.5, 0.5), 1.5)
  assert.ok(Math.abs(smartFocus(new Float32Array(448 * 448).fill(0.42)) - 0.42) < 0.01)
})
