// Render one interior swath at 108 MP coordinates, with a glass outline, a translucent
// subject and an edge-aware stroke crossing a tile boundary. Compare with two 512 px tiles.
export const glassSeam = async () => {
  const { Optics, defaults, packPrediction } = await import('/src/optical.js')
  const { frame, edits } = await import('/src/edits.js')
  const { canvas } = await import('/src/inference.js')
  const { haloFor } = await import('/src/tiled.js')
  const W = 12000,
    H = 9000,
    x0 = 5632,
    y0 = 4096,
    seam = x0 + 512
  const depth = Float32Array.from({ length: 448 ** 2 }, (_, k) => (k % 448 > 230 ? 0.32 : 0.12))
  const packed = packPrediction({ depth, confidence: depth })
  const layers = [
    {
      kind: 'portrait',
      width: 448,
      height: 448,
      map: Float32Array.from({ length: 448 * 448 }, (_, i) =>
        Math.max(0, 1 - Math.abs(225 - (i % 448)) / 4),
      ),
      opacity: 1,
    },
    {
      kind: 'protect',
      points: [
        [6000 / W, 4100 / H],
        [6340 / W, 4482 / H],
      ],
      radius: 12,
      feather: 0.8,
      edge: true,
      opacity: 1,
    },
    {
      kind: 'glass',
      points: [
        [5975 / W, 4392 / H],
        [6290 / W, 4292 / H],
        [6220 / W, 4600 / H],
        [5980 / W, 4541 / H],
      ],
      value: 0.4,
      opacity: 1,
      feather: 0.6,
    },
    { kind: 'fill', opacity: 1, width: 1, height: 1, pixels: new Uint8Array([38, 82, 195, 255]) },
  ]
  const options = {
    ...defaults,
    layers,
    lens: 135,
    aperture: 0.95,
    focus: 0.7,
    blur: 100,
    aberration: 90,
    highlight: 80,
    shape: 4,
    swirl: 80,
    quality: 32,
  }
  const halo = haloFor(W, H, layers),
    renderer = new Optics()
  function portion(x, w) {
    const left = x - halo,
      top = y0 - halo,
      width = w + 2 * halo,
      height = 512 + 2 * halo
    const c = canvas(width, height),
      g = c.getContext('2d')
    g.translate(-left, -top)
    g.fillStyle = '#2652c3'
    g.fillRect(left, top, width, height)
    for (let y = 3500; y < 5000; y += 41)
      for (let x = 5000; x < 7200; x += 51) {
        g.fillStyle = y % 2 ? 'white' : '#ffa913'
        g.fillRect(x, y, 11, 14)
      }
    g.fillStyle = '#c62309'
    g.fillRect(5940, 4087, 172, 325)
    const data = g.getImageData(0, 0, width, height),
      region = frame(W, H, left, top, width, height)
    const result = renderer.draw(data, packed, edits(layers, region, data), region, options)
    const out = canvas(w, 512),
      ctx = out.getContext('2d')
    ctx.drawImage(result, halo, halo, w, 512, 0, 0, w, 512)
    return ctx.getImageData(0, 0, w, 512).data
  }
  const common = portion(x0, 1024),
    a = portion(x0, 512),
    b = portion(seam, 512)
  let max = 0,
    mean = 0,
    seamMax = 0
  for (let i = 0; i < common.length; i++) {
    const col = i % 4096,
      actual = (col < 2048 ? a : b)[Math.floor(i / 4096) * 2048 + (col % 2048)]
    const err = Math.abs(common[i] - actual)
    mean += err
    max = Math.max(max, err)
    if (Math.abs(col - 2048) < 24) seamMax = Math.max(seamMax, err)
  }
  renderer.dispose()
  return { size: [W, H], halo, mean: mean / common.length, max, seamMax }
}
