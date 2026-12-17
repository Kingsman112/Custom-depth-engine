import { android, platform, base64, readTransfer, canvas } from './inference.js'
import { Directory, Filesystem } from '@capacitor/filesystem'
import { Share } from '@capacitor/share'
import { edits, frame } from './edits.js'
import { maxRadius } from './optical.js'
import { tileRegions } from './precision.js'

async function cacheFile(blob, path) {
  const step = 512 * 1024
  for (let i = 0; i < blob.size; i += step) {
    const data = base64(new Uint8Array(await blob.slice(i, i + step).arrayBuffer()))
    const options = { directory: Directory.Cache, path, data }
    if (i === 0) await Filesystem.writeFile(options)
    else await Filesystem.appendFile(options)
  }
}
const decode = async (transfer) => createImageBitmap(await readTransfer(transfer, true))
export async function openPhoto(file) {
  let bitmap,
    width,
    height,
    native = false
  if (android) {
    await cacheFile(file, 'focalis-source')
    try {
      const info = await platform.openSource()
      bitmap = await decode(info)
      width = info.width
      height = info.height
      native = true
    } catch (e) {
      if (!/Unsupported image type|region decoder/i.test(e.message)) throw e
    }
  }
  if (!native) {
    bitmap = await createImageBitmap(file)
    width = bitmap.width
    height = bitmap.height
  }
  const ratio = Math.min(1, (android ? 1280 : 1440) / Math.max(width, height))
  const preview = canvas(Math.max(1, Math.round(width * ratio)), Math.max(1, Math.round(height * ratio)))
  preview.getContext('2d').drawImage(bitmap, 0, 0, preview.width, preview.height)
  if (native) bitmap.close()
  return {
    file,
    width,
    height,
    native,
    preview,
    close() {
      if (!native) bitmap.close()
    },
    async read(x, y, w, h) {
      const c = canvas(w, h),
        ctx = c.getContext('2d')
      if (native) {
        const tile = await decode(await platform.region({ x, y, w, h }))
        try {
          ctx.drawImage(tile, 0, 0, w, h)
        } finally {
          tile.close()
        }
      } else ctx.drawImage(bitmap, x, y, w, h, 0, 0, w, h)
      return c
    },
  }
}
export function haloFor(width, height, layers) {
  const radius = Math.max(0, ...layers.filter((l) => l.edge && !l.hidden).map((l) => l.radius))
  return Math.ceil(
    maxRadius(Math.max(width, height)) * 1.14 + (Math.max(width, height) / 448) * 2 + radius + 16,
  )
}
export async function tiled(
  source,
  prediction,
  state,
  renderer,
  { stream = false, size = 512, progress = () => {}, signal } = {},
) {
  const { width: w, height: h } = source
  const halo = haloFor(w, h, state.layers)
  const out = stream ? null : canvas(w, h)
  const ctx = out?.getContext('2d', { alpha: false })
  const scratch = stream ? canvas(size, size) : null
  const tileCtx = scratch?.getContext('2d', { willReadFrequently: true })
  const total = Math.ceil(w / size) * Math.ceil(h / size)
  let done = 0
  try {
    if (stream) await platform.stream({ op: 'begin' })
    for (const t of tileRegions(w, h, size, halo)) {
      signal?.throwIfAborted()
      const { left, top, width, height } = t
      const c = await source.read(left, top, width, height)
      const pixels = c.getContext('2d').getImageData(0, 0, width, height)
      c.width = 1
      const region = frame(w, h, left, top, width, height)
      const result = renderer.draw(
        pixels,
        prediction,
        edits(state.layers, region, pixels),
        region,
        state,
      )
      const dx = t.x - left,
        dy = t.y - top
      if (stream) {
        tileCtx.drawImage(result, dx, dy, t.w, t.h, 0, 0, t.w, t.h)
        const data = base64(tileCtx.getImageData(0, 0, t.w, t.h).data)
        await platform.stream({ op: 'tile', x: t.x, y: t.y, w: t.w, h: t.h, data })
      } else ctx.drawImage(result, dx, dy, t.w, t.h, t.x, t.y, t.w, t.h)
      progress(++done / total)
      await new Promise((r) => setTimeout(r, 0))
    }
    signal?.throwIfAborted()
    if (stream) await platform.stream({ op: 'finish' })
    return out
  } catch (err) {
    if (stream) await platform.stream({ op: 'abort' }).catch(() => {})
    throw err
  }
}
export async function exportPhoto(source, prediction, state, renderer, format, share, progress, signal) {
  const stream = source.native && format === 'png'
  if (source.width * source.height > 24000000 && !stream)
    throw Error('Use Android PNG export for photos over 24 MP.')
  const result = await tiled(source, prediction, state, renderer, { stream, progress, signal })
  const path = stream ? 'focalis-stream.png' : 'focalis-export.' + format
  if (result) {
    const mime = 'image/' + (format === 'jpg' ? 'jpeg' : format)
    const blob = await new Promise((resolve) => result.toBlob(resolve, mime, 0.96))
    result.width = 1
    if (!blob || blob.type !== mime) throw Error('Cannot encode this format on this device')
    signal.throwIfAborted()
    if (!android) {
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = 'Focalis-' + Date.now() + '.' + format
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      return 'Download ready'
    }
    await cacheFile(blob, path)
  }
  signal.throwIfAborted()
  if (!share) {
    try {
      await platform.gallery({ streamed: stream, ext: format })
      return 'Saved to Pictures/Focalis'
    } catch (e) {
      if (!e.message.includes('Use Share')) throw e
    }
  }
  const { uri } = await Filesystem.getUri({ path, directory: Directory.Cache })
  await Share.share({ title: 'Focalis', files: [uri], dialogTitle: 'Save or share photo' })
  return 'Share sheet closed'
}
