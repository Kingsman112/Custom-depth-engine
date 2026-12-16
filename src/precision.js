// Sparse original-resolution correction tiles; untouched pixels retain default.
export class PrecisionMask {
  constructor(width, height, tile = 256) {
    this.width = width
    this.height = height
    this.tile = tile
    this.tiles = new Map()
  }
  get(x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 255
    const t = this.tile,
      k = Math.floor(x / t) + ',' + Math.floor(y / t)
    return this.tiles.get(k)?.[(y % t) * t + (x % t)] ?? 255
  }
  set(x, y, v) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return
    const t = this.tile,
      k = Math.floor(x / t) + ',' + Math.floor(y / t)
    let a = this.tiles.get(k)
    if (!a) {
      a = new Uint8Array(t * t).fill(255)
      this.tiles.set(k, a)
    }
    a[(y % t) * t + (x % t)] = Math.round(Math.max(0, Math.min(255, v)))
  }
  brush(x, y, r, value, feather = 0.4) {
    r = Math.max(1, r)
    for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(this.height - 1, Math.ceil(y + r)); j++)
      for (
        let i = Math.max(0, Math.floor(x - r));
        i <= Math.min(this.width - 1, Math.ceil(x + r));
        i++
      ) {
        const d = Math.hypot(i - x, j - y) / r
        if (d <= 1) {
          const a = Math.min(1, (1 - d) / Math.max(0.001, feather))
          this.set(i, j, this.get(i, j) * (1 - a) + value * a)
        }
      }
  }
  polygon(points, value) {
    if (points.length < 3) return
    const ys = points.map((p) => p[1])
    for (
      let y = Math.max(0, Math.floor(Math.min(...ys)));
      y <= Math.min(this.height - 1, Math.ceil(Math.max(...ys)));
      y++
    ) {
      const xs = []
      for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
        const a = points[i],
          b = points[j]
        if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]))
      }
      xs.sort((a, b) => a - b)
      for (let i = 0; i + 1 < xs.length; i += 2)
        for (
          let x = Math.max(0, Math.ceil(xs[i]));
          x <= Math.min(this.width - 1, Math.floor(xs[i + 1]));
          x++
        )
          this.set(x, y, value)
    }
  }
  clone() {
    const p = new PrecisionMask(this.width, this.height, this.tile)
    for (const [k, v] of this.tiles) p.tiles.set(k, v.slice())
    return p
  }
  region(x, y, w, h) {
    const out = new Uint8Array(w * h)
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) out[j * w + i] = this.get(x + i, y + j)
    return out
  }
}
export function* tileRegions(width, height, size = 1024, halo = 0) {
  for (let y = 0; y < height; y += size)
    for (let x = 0; x < width; x += size) {
      const w = Math.min(size, width - x),
        h = Math.min(size, height - y),
        left = Math.max(0, x - halo),
        top = Math.max(0, y - halo),
        right = Math.min(width, x + w + halo),
        bottom = Math.min(height, y + h + halo)
      yield { x, y, w, h, left, top, width: right - left, height: bottom - top }
    }
}
