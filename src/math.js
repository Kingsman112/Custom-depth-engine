export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v))
export const mix = (a, b, t) => a + (b - a) * t
export function sample(data, w, h, u, v) {
  const x = clamp(u * w - 0.5, 0, w - 1),
    y = clamp(v * h - 0.5, 0, h - 1),
    i = Math.floor(x),
    j = Math.floor(y)
  const a = j * w + i,
    b = a + (i + 1 < w ? 1 : 0),
    c = j + 1 < h ? w : 0
  return mix(mix(data[a], data[b], x - i), mix(data[a + c], data[b + c], x - i), y - j)
}
export function smartFocus(depth) {
  const bins = new Float64Array(64)
  for (let y = 56; y < 392; y += 3)
    for (let x = 56; x < 392; x += 3) {
      const d = depth[y * 448 + x]
      bins[Math.min(63, Math.floor(d * 64))] +=
        Math.exp(-((x - 224) ** 2 + (y - 224) ** 2) / 18000) * (0.4 + d)
    }
  let best = 0
  for (let i = 1; i < 64; i++) if (bins[i] > bins[best]) best = i
  return (best + 0.5) / 64
}
