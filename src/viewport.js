import { clamp } from './math.js'
import { frame } from './edits.js'
const $ = (id) => document.getElementById(id)
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
const center = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

export function viewport(onChange, onTool, enabled) {
  const stage = $('stage'),
    scene = $('scene'),
    guide = $('guide'),
    before = $('before'),
    view = $('view')
  let source,
    zoom = 1,
    left = 0,
    top = 0,
    ratio = 1,
    hand = false,
    drag = false,
    stroke = false
  let current,
    whole,
    version = 0,
    timer,
    compare = false
  const fingers = new Map()
  const W = () => stage.clientWidth,
    H = () => stage.clientHeight
  function locate(e) {
    const rect = stage.getBoundingClientRect()
    return { x: e.clientX - rect.left - stage.clientLeft, y: e.clientY - rect.top - stage.clientTop }
  }
  function split() {
    const x = (+$('divider').value / 100) * W()
    $('split').style.setProperty('--position', $('divider').value + '%')
    before.style.clipPath =
      'inset(0 ' +
      Math.max(0, parseFloat(scene.style.left) + parseFloat(scene.style.width) - x) +
      'px 0 0)'
  }
  function showCompare(value) {
    compare = value
    $('split').hidden = !value
    $('compare').setAttribute('aria-pressed', String(value))
    before.style.display = value ? 'block' : 'none'
    if (source) split()
  }
  function position() {
    const r = current.region
    Object.assign(scene.style, {
      left: left + r.left * ratio + 'px',
      top: top + r.top * ratio + 'px',
      width: r.w * ratio + 'px',
      height: r.h * ratio + 'px',
    })
    split()
  }
  function display(next) {
    current = next
    for (const c of [view, before]) {
      c.width = next.image.width
      c.height = next.image.height
    }
    before.getContext('2d').putImageData(next.image, 0, 0)
    view.getContext('2d').drawImage(before, 0, 0)
    position()
    onChange()
  }
  function layout() {
    if (!source) return
    const w = source.width * ratio,
      h = source.height * ratio
    left = w <= W() ? (W() - w) / 2 : clamp(left, W() - w, 0)
    top = h <= H() ? (H() - h) / 2 : clamp(top, H() - h, 0)
    $('zoom').textContent = zoom <= 1 ? 'Fit' : zoom.toFixed(1) + '×'
    clearTimeout(timer)
    const token = ++version
    if (current !== whole) display(whole)
    else position()
    if (zoom <= 1) return
    timer = setTimeout(async () => {
      const x = Math.max(0, Math.floor(-left / ratio) - 24),
        y = Math.max(0, Math.floor(-top / ratio) - 24)
      const rw = Math.min(source.width, Math.ceil((W() - left) / ratio) + 24) - x
      const rh = Math.min(source.height, Math.ceil((H() - top) / ratio) + 24) - y
      if (Math.max(rw, rh) > 1700 || rw < 1 || rh < 1) return
      try {
        const crop = await source.read(x, y, rw, rh)
        if (token !== version || stroke) return
        display({
          image: crop.getContext('2d').getImageData(0, 0, rw, rh),
          region: frame(source.width, source.height, x, y, rw, rh),
        })
      } catch (e) {
        if (token === version)
          $('status').textContent = 'Full resolution preview unavailable · ' + e.message
      }
    }, 130)
  }
  function magnify(next, from = { x: W() / 2, y: H() / 2 }, to = from) {
    if (!source) return
    const old = ratio
    const fit = Math.min(W() / source.width, H() / source.height)
    zoom = clamp(next, 1, Math.max(8, 4 / fit))
    ratio = zoom * fit
    left = to.x - ((from.x - left) * ratio) / old
    top = to.y - ((from.y - top) * ratio) / old
    layout()
  }
  function fit() {
    guide.width = W()
    guide.height = H()
    magnify(1)
  }
  new ResizeObserver(fit).observe(stage)
  $('plus').onclick = () => magnify(zoom * 2)
  $('minus').onclick = () => magnify(zoom / 2)
  $('zoom').onclick = fit
  $('divider').oninput = split
  $('compare').onclick = () => showCompare(!compare)
  $('pan').onclick = () => {
    hand = !hand
    $('pan').setAttribute('aria-pressed', String(hand))
  }
  stage.onwheel = (e) => {
    if (!source || !enabled()) return
    e.preventDefault()
    magnify(zoom * Math.exp(-e.deltaY * 0.002), locate(e))
  }
  function point(p) {
    return [clamp((p.x - left) / (source.width * ratio)), clamp((p.y - top) / (source.height * ratio))]
  }
  function endStroke(type, p) {
    if (stroke) onTool(type, p ? point(p) : null)
    stroke = false
    guide.getContext('2d').clearRect(0, 0, W(), H())
  }
  stage.onpointerdown = (e) => {
    if (!source || !enabled() || compare || e.target.closest('button,input') || e.button !== 0) return
    const p = locate(e)
    fingers.set(e.pointerId, p)
    stage.setPointerCapture(e.pointerId)
    if (fingers.size >= 2) {
      endStroke('cancel')
      drag = true
      return
    }
    drag =
      hand ||
      p.x < left ||
      p.y < top ||
      p.x > left + source.width * ratio ||
      p.y > top + source.height * ratio
    if (!drag) {
      stroke = true
      onTool('start', point(p))
    }
  }
  stage.onpointermove = (e) => {
    if (!fingers.has(e.pointerId)) return
    const p = locate(e),
      old = fingers.get(e.pointerId),
      [a, b] = fingers.values()
    fingers.set(e.pointerId, p)
    if (fingers.size >= 2) {
      const [c, d] = fingers.values()
      magnify((zoom * distance(c, d)) / Math.max(1, distance(a, b)), center(a, b), center(c, d))
    } else if (drag) {
      left += p.x - old.x
      top += p.y - old.y
      layout()
    } else if (stroke) onTool('move', point(p))
  }
  stage.onlostpointercapture =
    stage.onpointerup =
    stage.onpointercancel =
      (e) => {
        if (!fingers.delete(e.pointerId)) return
        if (!fingers.size) {
          endStroke(e.type === 'pointerup' ? 'end' : 'cancel', locate(e))
          drag = false
        }
      }
  return {
    set(next) {
      clearTimeout(timer)
      version++
      fingers.clear()
      stroke = false
      source = next
      scene.hidden = $('stage-tools').hidden = !source
      $('empty').hidden = !!source
      showCompare(false)
      if (!source) {
        whole = current = null
        before.width = view.width = 1
        return
      }
      const c = source.preview
      whole = {
        image: c.getContext('2d').getImageData(0, 0, c.width, c.height),
        region: frame(source.width, source.height),
      }
      current = whole
      fit()
      display(whole)
    },
    resetTool() {
      hand = false
      $('pan').setAttribute('aria-pressed', 'false')
      showCompare(false)
    },
    get data() {
      return current
    },
    get preview() {
      return whole?.image
    },
    paint(result) {
      view.getContext('2d').drawImage(result, 0, 0)
    },
    guide(points, radius, outline) {
      const g = guide.getContext('2d')
      g.clearRect(0, 0, W(), H())
      const coords = ([x, y]) => [left + x * ratio * source.width, top + y * ratio * source.height]
      g.beginPath()
      if (outline) {
        for (const p of points) g.lineTo(...coords(p))
        g.closePath()
      } else g.arc(...coords(points.at(-1)), Math.max(3, radius * ratio), 0, Math.PI * 2)
      g.lineWidth = 1.6
      g.strokeStyle = '#d9fa79'
      g.shadowBlur = 3
      g.shadowColor = 'black'
      g.stroke()
    },
  }
}
