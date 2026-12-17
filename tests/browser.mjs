import { chromium } from 'playwright'
import { createServer, preview } from 'vite'
import { mkdirSync } from 'node:fs'
import assert from 'node:assert/strict'
import { glassSeam } from './tile-fixture.mjs'

mkdirSync('test-results', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH,
  args: ['--enable-unsafe-swiftshader', '--no-sandbox'],
})
const dev = await createServer({
  server: { host: '127.0.0.1', port: 5180 },
  optimizeDeps: {
    include: ['@capacitor/core', '@capacitor/share', '@capacitor/filesystem', 'onnxruntime-web/wasm'],
  },
})
await dev.listen()
const server = await preview({ preview: { host: '127.0.0.1', port: 5181 } })
const errors = []
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true })
  page.on('pageerror', (e) => {
    console.log(e)
    errors.push(e.message)
  })
  page.on('console', (m) => {
    if (['warning', 'error'].includes(m.type())) console.log(m.text().slice(0, 300))
    if (m.type() === 'error') errors.push(m.text())
  })
  page.setDefaultTimeout(120000)
  await page.goto(dev.resolvedUrls.local[0])
  const metrics = await page.evaluate(async () => {
    const { defaults, Optics, packPrediction } = await import('/src/optical.js')
    const { edits, frame } = await import('/src/edits.js')
    const { tiled } = await import('/src/tiled.js')
    const { canvas } = await import('/src/inference.js')
    const w = 461,
      h = 289
    const src = canvas(w, h),
      g = src.getContext('2d')
    g.fillStyle = '#131527'
    g.fillRect(0, 0, w, h)
    for (let x = 0; x < w; x += 21)
      for (let y = 0; y < h; y += 25) {
        g.fillStyle = x % 2 ? '#ffd275' : '#ffffff'
        g.beginPath()
        g.arc(x, y, 3, 0, Math.PI * 2)
        g.fill()
      }
    g.fillStyle = '#ca3341'
    g.fillRect(125, 31, 130, 210)
    const read = async (x, y, width, height) => {
      const tile = canvas(width, height)
      tile.getContext('2d').drawImage(src, x, y, width, height, 0, 0, width, height)
      return tile
    }
    const data = g.getImageData(0, 0, w, h),
      region = frame(w, h),
      renderer = new Optics()
    const depth = Float32Array.from({ length: 448 * 448 }, (_, i) =>
      i % 448 > 120 && i % 448 < 247 && Math.floor(i / 448) > 46 && Math.floor(i / 448) < 374
        ? 0.85
        : 0.12,
    )
    const prediction = packPrediction({ depth, confidence: depth })
    const layer = {
      kind: 'lasso',
      points: [
        [0.3, 0.2],
        [0.5, 0.2],
        [0.5, 0.7],
        [0.3, 0.7],
      ],
      feather: 0,
      opacity: 1,
    }
    const state = {
      ...defaults,
      blur: 70,
      lens: 85,
      focus: 0.85,
      shape: 3,
      swirl: 65,
      aberration: 50,
      quality: 32,
      layers: [layer],
    }
    const mask = edits(state.layers, region, data)
    function pixels(opts) {
      const c = canvas(w, h),
        ctx = c.getContext('2d')
      ctx.drawImage(renderer.draw(data, prediction, mask, region, opts), 0, 0)
      return ctx.getImageData(0, 0, w, h).data
    }
    const diff = (a, b) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]), 0) / a.length
    const raw = pixels({ ...state, blur: 0 }),
      whole = pixels(state)
    const tile = await tiled({ width: w, height: h, read }, prediction, state, renderer, { size: 141 })
    const stitched = tile.getContext('2d').getImageData(0, 0, w, h).data
    let max = 0,
      protectedError = 0
    for (let i = 0; i < whole.length; i++) max = Math.max(max, Math.abs(stitched[i] - whole[i]))
    for (let y = 65; y < 180; y++)
      for (let x = 145; x < 220; x++)
        for (let k = 0; k < 3; k++) {
          const i = (y * w + x) * 4 + k
          protectedError = Math.max(protectedError, Math.abs(whole[i] - data.data[i]))
        }
    const variants = [0, 1, 2, 4].map((shape) => diff(whole, pixels({ ...state, shape })))
    renderer.dispose()
    return {
      identity: diff(raw, data.data),
      edit: diff(whole, data.data),
      mean: diff(stitched, whole),
      max,
      protectedError,
      variants,
      fixture: src.toDataURL(),
    }
  })
  const { fixture, ...stats } = metrics
  console.log('Optical regression', stats)
  assert.ok(stats.identity < 0.01 && stats.edit > 2 && stats.protectedError === 0)
  assert.ok(stats.mean < 0.15 && stats.max < 20, 'Tiled rendering diverges from whole image')
  assert.ok(stats.variants.every((x) => x > 0.05))
  const large = await page.evaluate(glassSeam)
  console.log('108 MP glass and portrait tile comparison', large)
  assert.ok(large.mean < 0.05 && large.max < 16 && large.seamMax < 10, 'Glass edge or seam diverged')
  const fill = async () =>
    page.evaluate(async () => {
      const { reconstruct, canvas } = await import('/src/inference.js')
      const width = 256,
        height = 192,
        c = canvas(width, height),
        g = c.getContext('2d')
      const grad = g.createLinearGradient(0, 0, width, height)
      grad.addColorStop(0, '#335381')
      grad.addColorStop(1, '#e7c279')
      g.fillStyle = grad
      g.fillRect(0, 0, width, height)
      g.fillStyle = '#ec2b38'
      g.fillRect(100, 72, 50, 60)
      const data = new Uint8Array(width * height)
      for (let y = 68; y < 136; y++) for (let x = 96; x < 154; x++) data[y * width + x] = 255
      const { pixels } = await reconstruct(c, { width, height, data })
      return Array.from(pixels.filter((v, i) => data[Math.floor(i / 4)] > 0 && i % 4 !== 3))
    })
  const opt = await fill()
  await page.route('**/fill.onnx', (r) =>
    r.fulfill({ path: '.models/migan.onnx', contentType: 'application/octet-stream' }),
  )
  const ref = await fill()
  await page.unroute('**/fill.onnx')
  const mae = opt.reduce((sum, v, i) => sum + Math.abs(v - ref[i]), 0) / ref.length
  console.log('Background INT8 mean absolute error', mae)
  assert.ok(mae < 4)
  await page.goto(server.resolvedUrls.local[0])
  const $ = (q) => page.locator(q)
  await $('#file').setInputFiles({
    name: 'portrait.png',
    mimeType: 'image/png',
    buffer: Buffer.from(fixture.split(',')[1], 'base64'),
  })
  await page.waitForFunction(() => !document.querySelector('#save').disabled)
  assert.match(await $('#status').innerText(), /2 depth models/)
  console.log('Both quantized depth models loaded')
  await $('[data-panel=depth-panel]').click()
  await $('[data-mode="2"]').click()
  assert.ok(await $('#legend').isVisible())
  await page.screenshot({ path: 'test-results/confidence.png' })
  await $('#portrait').click()
  await page.waitForFunction(() => document.querySelector('#count').textContent === '1')
  await $('[data-panel=brush-panel]').click()
  await $('[data-tool=lasso]').click()
  const box = await $('#stage').boundingBox()
  const x = box.x + box.width * 0.5,
    y = box.y + box.height * 0.5
  await page.mouse.move(x - 72, y - 60)
  await page.mouse.down()
  for (const [a, b] of [
    [22, -60],
    [22, 50],
    [-72, 50],
    [-72, -60],
  ])
    await page.mouse.move(x + a, y + b, { steps: 4 })
  await page.mouse.up()
  assert.equal(await $('#count').textContent(), '2')
  await $('#undo').click()
  assert.equal(await $('#count').textContent(), '1')
  await $('#redo').click()
  assert.equal(await $('#count').textContent(), '2')
  await $('[data-panel=depth-panel]').click()
  await $('#fill').click()
  await page.waitForFunction(() => !document.querySelector('#editor').disabled)
  assert.equal(await $('#count').textContent(), '3', await $('#status').innerText())
  await $('#detail').click()
  await page.touchscreen.tap(x, y)
  await page.waitForFunction(() => !document.querySelector('#editor').disabled)
  assert.equal(await $('#count').textContent(), '4', await $('#status').innerText())
  console.log('Portrait, lasso, MI-GAN and small-object crop passed')
  await $('#compare').click()
  await $('#divider').fill('36')
  await page.screenshot({ path: 'test-results/compare.png' })
  await $('#compare').click()
  assert.equal(await $('#compare').getAttribute('aria-pressed'), 'false')
  const rect = await $('#stage').boundingBox()
  const cx = rect.x + rect.width / 2,
    cy = rect.y + rect.height / 2
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 })
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  )
  async function touch(type, d) {
    await cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: d
        ? [
            { x: cx - d, y: cy, id: 5 },
            { x: cx + d, y: cy, id: 7 },
          ]
        : [],
    })
  }
  await touch('touchStart', 28)
  await touch('touchMove', 77)
  await touch('touchEnd', 0)
  await page.waitForFunction(() => document.querySelector('#zoom').textContent !== 'Fit', null, {
    timeout: 3000,
  })
  assert.equal(await $('#count').textContent(), '4')
  await $('#zoom').click()
  await $('[data-panel=layers-panel]').click()
  await page.getByLabel('Delete Fine depth 4').click()
  await $('#undo').click()
  await $('#save-project').click()
  await $('#name').fill('Studio test')
  await $('#project-form button').click()
  await $('.saved').waitFor()
  await page.reload()
  await $('#projects').click()
  await $('.saved button').first().click()
  await page.waitForFunction(() => !document.querySelector('#save').disabled)
  assert.equal(await $('#count').textContent(), '4')
  await $('#redo').click()
  assert.equal(await $('#count').textContent(), '3')
  await $('#undo').click()
  await $('#undo').click()
  assert.equal(await $('#count').textContent(), '3')
  await $('#redo').click()
  assert.equal(await $('#count').textContent(), '4')
  await $('#save').click()
  await $('#format').selectOption('png')
  const dl = page.waitForEvent('download')
  await $('#download').click()
  const file = await dl
  await file.saveAs('test-results/export.png')
  assert.equal(await file.failure(), null)
  await $('#close-export').click()
  for (const [width, height] of [
    [320, 650],
    [820, 390],
    [1280, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await page.screenshot({ path: 'test-results/studio-' + width + '.png', fullPage: true })
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
  assert.deepEqual(errors, [])
  console.log('Undo, redo, compare, pinch, persistence, export and screen sizes passed')
} finally {
  await browser.close()
  await dev.close()
  server.httpServer.close()
}
