import { clamp, mix, sample } from './math.js'
export const labels = {
  protect: 'Protect',
  blur: 'Blur',
  depth: 'Paint depth',
  lasso: 'Lasso',
  glass: 'Glass',
  object: 'Object',
  portrait: 'Portrait',
  detail: 'Fine depth',
  fill: 'Background',
}
export class History {
  constructor(state, saved) {
    this.value = state
    this.past = saved?.past?.slice(-60) || []
    this.future = saved?.future?.slice(-60) || []
  }
  commit(next) {
    if (this.value === next) return
    this.past.push(this.value)
    if (this.past.length > 60) this.past.shift()
    this.future = []
    this.value = next
  }
  undo() {
    if (this.past.length) {
      this.future.push(this.value)
      this.value = this.past.pop()
    }
  }
  redo() {
    if (this.future.length) {
      this.past.push(this.value)
      this.value = this.future.pop()
    }
  }
}
export function frame(width, height, left = 0, top = 0, w = width, h = height) {
  return { width, height, left, top, w, h }
}
const distance = (pixels, a, b) =>
  Math.hypot(pixels[a] - pixels[b], pixels[a + 1] - pixels[b + 1], pixels[a + 2] - pixels[b + 2])
// A connected selection must agree with the seed in colour or depth and stay on this side of local edges.
export function selectObject(image, depth, [u, v], tolerance) {
  const { width: w, height: h, data } = image,
    n = w * h,
    z = new Float32Array(n)
  const seed = clamp(Math.floor(v * h), 0, h - 1) * w + clamp(Math.floor(u * w), 0, w - 1)
  for (let i = 0; i < n; i++)
    z[i] = sample(depth, 448, 448, ((i % w) + 0.5) / w, (Math.floor(i / w) + 0.5) / h)
  const queue = new Int32Array(n),
    map = new Uint8Array(n)
  let start = 0,
    end = 1
  queue[0] = seed
  map[seed] = 255
  const spread = 0.4 + tolerance * 1.8
  while (start < end) {
    const i = queue[start++]
    for (const j of [i - 1, i + 1, i - w, i + w]) {
      if (j < 0 || j >= n || map[j] || Math.abs((i % w) - (j % w)) > 1) continue
      const local = distance(data, i * 4, j * 4) / 130 + Math.abs(z[i] - z[j]) * 8
      const global = distance(data, seed * 4, j * 4) / 260 + Math.abs(z[seed] - z[j]) * 5
      if (local < spread && global < spread) {
        map[j] = 255
        queue[end++] = j
      }
    }
  }
  return { kind: 'object', map, width: w, height: h }
}
export function snap(points, image, range) {
  const { width: w, height: h, data } = image
  if (!range || w < 3 || h < 3) return points
  return points.map(([u, v]) => {
    let best = 28,
      point = [u, v]
    for (let j = -range; j <= range; j++)
      for (let i = -range; i <= range; i++) {
        const x = Math.floor(u * w) + i,
          y = Math.floor(v * h) + j
        if (x <= 0 || y <= 0 || x >= w - 1 || y >= h - 1) continue
        const k = (y * w + x) * 4,
          score =
            Math.max(distance(data, k - 4, k + 4), distance(data, k - w * 4, k + w * 4)) -
            Math.hypot(i, j) * 14
        if (score > best) {
          best = score
          point = [(x + 0.5) / w, (y + 0.5) / h]
        }
      }
    return point
  })
}
function polygon(points, w, h, feather) {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const g = c.getContext('2d')
  g.beginPath()
  for (const [x, y] of points) g.lineTo(x, y)
  g.closePath()
  if (feather > 0) g.filter = 'blur(' + feather + 'px)'
  g.fill('evenodd')
  return g.getImageData(0, 0, w, h).data
}
// Rasterise only this viewport or export tile. Records are immutable in normalized original coordinates.
// RGB channels hold target depth, depth opacity and protection. A is the glass matte.
export function edits(layers, region, image, base) {
  const { width: w, height: h } = image
  const out = base ? base.slice() : new Uint8Array(w * h * 4),
    px = image.data
  const { width: W, height: H, left, top, w: rw, h: rh } = region
  const point = ([u, v]) => [((u * W - left) * w) / rw, ((v * H - top) * h) / rh]
  const scale = w / rw
  for (const layer of layers) {
    if (layer.hidden || layer.kind === 'fill' || layer.opacity === 0) continue
    const { kind, opacity = 1 } = layer
    function write(i, alpha, value = layer.value) {
      const k = i * 4,
        a = clamp(alpha * opacity)
      if (a <= 0) return
      if (kind === 'glass') {
        out[k + 3] = Math.round(255 * mix(out[k + 3] / 255, value, a))
      } else if (kind === 'depth' || kind === 'detail' || kind === 'blur') {
        const old = (out[k + 1] / 255) * (1 - a),
          total = old + a
        out[k] = Math.round((value * 255 * a + out[k] * old) / total)
        out[k + 1] = Math.round(total * 255)
        if (kind === 'blur') {
          out[k + 2] = Math.round(out[k + 2] * (1 - a))
          out[k + 3] = Math.round(out[k + 3] * (1 - a))
        }
      } else out[k + 2] = Math.round(mix(out[k + 2], 255, a))
    }
    if (layer.map) {
      const r = layer.rect || { x: 0, y: 0, w: 1, h: 1 }
      for (let y = 0; y < h; y++) {
        const v = ((top + ((y + 0.5) * rh) / h) / H - r.y) / r.h
        if (v < 0 || v > 1) continue
        for (let x = 0; x < w; x++) {
          const u = ((left + ((x + 0.5) * rw) / w) / W - r.x) / r.w
          if (u < 0 || u > 1) continue
          const m = sample(layer.map, layer.width, layer.height, u, v)
          if (kind === 'detail') write(y * w + x, clamp(Math.min(u, v, 1 - u, 1 - v) * 10), m)
          else write(y * w + x, kind === 'portrait' ? m : m / 255)
        }
      }
      continue
    }
    const points = layer.points.map(point)
    if (kind === 'lasso' || kind === 'glass') {
      if (points.length < 3) continue
      const mask = polygon(points, w, h, Math.min(4, layer.feather * 4 * scale))
      for (let i = 0; i < w * h; i++) {
        if (!mask[4 * i + 3]) continue
        let alpha = mask[4 * i + 3] / 255
        if (kind === 'glass') {
          // Estimate local transmission using a user-drawn glass boundary. Keep bright reflections crisp.
          const k = i * 4,
            peak = Math.max(px[k], px[k + 1], px[k + 2]) / 255
          const dx = i % w > 0 ? distance(px, k, k - 4) : 0,
            dy = i >= w ? distance(px, k, k - w * 4) : 0
          const specular = clamp((peak - 0.72) * 3 + Math.hypot(dx, dy) / 255)
          write(i, alpha, mix(layer.value, 1, specular))
        } else write(i, alpha)
      }
      continue
    }
    const r = Math.max(0.51, layer.radius * scale)
    const coverage = new Uint8Array(w * h)
    for (let j = 0; j < points.length; j++) {
      const [x, y] = points[j],
        [a, b] = points[j - 1] || points[j]
      const dx = x - a,
        dy = y - b,
        len = dx * dx + dy * dy
      const xmin = Math.max(0, Math.floor(Math.min(a, x) - r)),
        xmax = Math.min(w - 1, Math.ceil(Math.max(a, x) + r))
      const ymin = Math.max(0, Math.floor(Math.min(b, y) - r)),
        ymax = Math.min(h - 1, Math.ceil(Math.max(b, y) + r))
      for (let row = ymin; row <= ymax; row++)
        for (let col = xmin; col <= xmax; col++) {
          const t = len ? clamp(((col + 0.5 - a) * dx + (row + 0.5 - b) * dy) / len) : 0
          const cx = a + t * dx,
            cy = b + t * dy
          const dist = Math.hypot(col + 0.5 - cx, row + 0.5 - cy)
          if (dist > r) continue
          const i = row * w + col,
            anchor = clamp(Math.floor(cy), 0, h - 1) * w + clamp(Math.floor(cx), 0, w - 1)
          const edge = layer.edge ? Math.exp(-(distance(px, 4 * i, 4 * anchor) ** 2) / 4000) : 1
          const strength = clamp((1 - dist / r) / Math.max(0.01, layer.feather)) * edge
          coverage[i] = Math.max(coverage[i], Math.round(255 * strength))
        }
    }
    for (let i = 0; i < coverage.length; i++) if (coverage[i]) write(i, coverage[i] / 255)
  }
  return out
}
