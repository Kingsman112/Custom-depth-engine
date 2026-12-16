// Inputs must be spatially aligned inverse-depth maps (larger = nearer).
function normalize(data) {
  const valid = Array.from(data)
    .filter(Number.isFinite)
    .sort((a, b) => a - b)
  if (!valid.length) throw Error('Empty depth prediction')
  const lo = valid[Math.floor((valid.length - 1) * 0.02)],
    hi = valid[Math.floor((valid.length - 1) * 0.98)]
  return Float32Array.from(data, (v) =>
    Number.isFinite(v) ? Math.max(0, Math.min(1, (v - lo) / Math.max(1e-6, hi - lo))) : NaN,
  )
}
export function fuseDepth(predictions, weights = predictions.map(() => 1)) {
  if (!predictions.length || predictions.some((p) => p.length !== predictions[0].length))
    throw Error('Depth maps must have identical dimensions')
  const maps = predictions.map(normalize),
    n = maps[0].length,
    depth = new Float32Array(n),
    confidence = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const values = maps
      .map((m, j) => ({ v: m[i], w: weights[j] ?? 1 }))
      .filter((p) => Number.isFinite(p.v) && p.w > 0)
      .sort((a, b) => a.v - b.v)
    if (!values.length) {
      depth[i] = 0.5
      continue
    }
    const total = values.reduce((s, p) => s + p.w, 0)
    let cumulative = 0,
      median = values[0].v
    for (const p of values) {
      cumulative += p.w
      if (cumulative >= total / 2) {
        median = p.v
        break
      }
    }
    let sum = 0,
      w = 0,
      error = 0
    for (const p of values) {
      const d = Math.abs(p.v - median),
        k = p.w / (1 + 16 * d * d)
      sum += p.v * k
      w += k
      error += p.w * d
    }
    depth[i] = sum / w
    confidence[i] =
      values.length < 2 ? 0 : (Math.exp((-6 * error) / total) * values.length) / maps.length
  }
  return { depth, confidence }
}
