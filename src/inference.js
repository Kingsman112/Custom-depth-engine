import { Capacitor, registerPlugin } from '@capacitor/core'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { sample, clamp } from './math.js'
export const platform = registerPlugin('Focalis')
export const android = Capacitor.getPlatform() === 'android'
function wasm(model, inputs) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./ai.worker.js', import.meta.url), { type: 'module' })
    const finish = (err, value) => {
      worker.terminate()
      err ? reject(Error(err)) : resolve(value)
    }
    worker.onerror = (e) => finish(e.message || 'Inference worker failed')
    worker.onmessage = (e) => finish(e.data.error, e.data)
    worker.postMessage({ model, inputs })
  })
}
export function base64(bytes) {
  let value = ''
  for (let i = 0; i < bytes.length; i += 32768)
    value += String.fromCharCode(...bytes.subarray(i, i + 32768))
  return btoa(value)
}
export async function readTransfer({ uri, cacheName }, asBlob = false) {
  if (!/^focalis-(ai|tile)-[a-zA-Z0-9_-]+\.(bin|png)$/.test(cacheName))
    throw Error('Invalid image transfer')
  try {
    const response = await fetch(Capacitor.convertFileSrc(uri), { cache: 'no-store' })
    if (!response.ok) throw Error('Could not read the local photo data')
    return await (asBlob ? response.blob() : response.arrayBuffer())
  } finally {
    await Filesystem.deleteFile({ path: cacheName, directory: Directory.Cache }).catch(() => {})
  }
}
export function canvas(w, h) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}
function resize(source, w, h) {
  const c = canvas(w, h),
    g = c.getContext('2d')
  g.imageSmoothingQuality = 'high'
  g.drawImage(source, 0, 0, w, h)
  return g.getImageData(0, 0, w, h).data
}
export async function prediction(source, model, useWasm = !android) {
  const portrait = model === 'portrait',
    n = portrait ? 512 : 448,
    size = n * n
  const rgba = resize(source, n, n)
  let values,
    backend = 'WASM'
  if (!useWasm) {
    const rgb = new Uint8Array(size * 3)
    for (let i = 0; i < size; i++) for (let c = 0; c < 3; c++) rgb[i * 3 + c] = rgba[i * 4 + c]
    const result = await platform.infer({ model, data: base64(rgb) })
    values = new Float32Array(await readTransfer(result))
    backend = result.backend
  } else {
    const data = new Float32Array(3 * size)
    const mean = portrait ? [0.5, 0.5, 0.5] : [0.485, 0.456, 0.406],
      sd = portrait ? [0.5, 0.5, 0.5] : [0.229, 0.224, 0.225]
    for (let i = 0; i < size; i++)
      for (let c = 0; c < 3; c++) data[i + size * c] = (rgba[i * 4 + c] / 255 - mean[c]) / sd[c]
    values = (await wasm(model, [{ data, dims: [1, 3, n, n] }])).data
  }
  if (values.length !== size || !values.every(Number.isFinite))
    throw Error('Invalid prediction from ' + model)
  return { values, backend }
}
export async function estimate(photo, notify, retry = false) {
  notify(retry ? 'Retrying depth…' : 'Estimating depth · 1 of 2')
  const primary = await prediction(photo, 'depth', retry || !android)
  let maps = [primary.values],
    backend = primary.backend
  if (!retry)
    try {
      notify('Checking depth · 2 of 2')
      const second = await prediction(photo, 'second')
      maps.push(second.values)
      if (second.backend !== backend) backend += ' + ' + second.backend
    } catch (e) {
      console.warn('Second depth network unavailable', String(e))
    }
  notify('Aligning depth and confidence')
  const result = await wasm('fusion', maps)
  return { ...result, backend, models: maps.length }
}
// Estimate locally on a magnified crop and align its relative scale and offset to the global prediction.
export async function detail(crop, rect, global) {
  const { values } = await prediction(crop, 'depth')
  let sum = 0,
    mean = 0,
    squares = 0,
    cross = 0,
    count = 0
  for (let y = 0; y < 448; y += 3)
    for (let x = 0; x < 448; x += 3) {
      const v = values[y * 448 + x],
        g = sample(
          global,
          448,
          448,
          rect.x + (rect.w * (x + 0.5)) / 448,
          rect.y + (rect.h * (y + 0.5)) / 448,
        )
      sum += v
      mean += g
      squares += v * v
      cross += v * g
      count++
    }
  const scale = Math.max(
    0,
    (cross - (sum * mean) / count) / Math.max(1e-7, squares - (sum * sum) / count),
  )
  const offset = (mean - scale * sum) / count
  return {
    rect,
    kind: 'detail',
    map: Float32Array.from(values, (v) => clamp(v * scale + offset)),
    width: 448,
    height: 448,
  }
}
export async function reconstruct(source, coverage) {
  const w = coverage.width,
    h = coverage.height,
    n = w * h,
    pixels = resize(source, w, h)
  const image = new Uint8Array(3 * n),
    mask = new Uint8Array(n)
  let missing = 0
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < 3; k++) image[k * n + i] = pixels[4 * i + k]
    mask[i] = coverage.data[i] > 0.1 ? 0 : 255
    if (!mask[i]) missing++
  }
  if (missing === 0 || missing >= 0.95 * n)
    throw Error('Protect a subject and leave some background visible first.')
  // Hide a small extra rim so source fringe colours cannot seed the inpainted background.
  const grown = mask.slice()
  let visible = n - missing
  for (let i = 0; i < n; i++)
    if (mask[i] === 0) {
      const x = i % w,
        y = Math.floor(i / w)
      for (let dy = Math.max(-2, -y); dy <= Math.min(2, h - y - 1); dy++)
        for (let dx = Math.max(-2, -x); dx <= Math.min(2, w - x - 1); dx++) {
          const k = i + dy * w + dx
          if (grown[k]) {
            grown[k] = 0
            visible--
          }
        }
    }
  const { data } = await wasm('fill', {
    image: { data: image, dims: [1, 3, h, w] },
    mask: { data: visible > n * 0.05 ? grown : mask, dims: [1, 1, h, w] },
  })
  if (!(data instanceof Uint8Array) || data.length !== n * 3)
    throw Error('Unexpected background image format')
  for (let i = 0; i < n; i++) for (let k = 0; k < 3; k++) pixels[i * 4 + k] = data[k * n + i]
  return { kind: 'fill', pixels, width: w, height: h }
}
