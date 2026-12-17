import { canvas, android, detail, estimate, prediction, reconstruct } from './inference.js'
import { clamp, sample, smartFocus } from './math.js'
import { edits, frame, History, labels, selectObject, snap } from './edits.js'
import { defaults, Optics, packPrediction } from './optical.js'
import { openPhoto, exportPhoto } from './tiled.js'
import { projects } from './projects.js'
import { viewport } from './viewport.js'

const $ = (id) => document.getElementById(id)
const all = (q) => Array.from(document.querySelectorAll(q))
const status = (s) => ($('status').textContent = s)
const pressed = (element, value) => element.setAttribute('aria-pressed', String(value))
const message = (e) => (e instanceof Error ? e.message : String(e))
let source,
  analysis,
  packed,
  history,
  renderer,
  tool = 'focus',
  mode = 0,
  busy = false,
  draft,
  action,
  project = ''
let cache,
  request = 0,
  renderOpt
const state = () => history.value
const workspace = viewport(
  () => draw(),
  gesture,
  () => !!history && !busy,
)
const controls = {}
const definitions = [
  ['blur', 'Blur intensity', 0, 100, 1, '%'],
  ['aperture', 'Aperture', [0.95, 1.4, 1.8, 2.8, 4, 5.6, 8, 11, 16], (v) => 'f/' + v],
  ['lens', 'Focal length', [24, 35, 50, 85, 105, 135], (v) => v + ' mm'],
  ['shape', 'Bokeh shape', ['Round', 'Hexagonal', 'Anamorphic', 'Cat eye', 'Custom blades']],
  [
    'quality',
    'Sampling',
    [32, 64, 96, 128],
    (v) => ({ 32: 'Fast', 64: 'Smart', 96: 'Pro', 128: 'Ultra' })[v],
  ],
  ['blades', 'Aperture blades', 3, 16, 1, ''],
  ['rotation', 'Blade rotation', 0, 180, 1, '°'],
  ['subjectDistance', 'Focus distance', 0.5, 10, 0.1, ' m'],
  ['swirl', 'Swirl', 0, 100, 1, '%'],
  ['highlight', 'Highlight bloom', 0, 100, 1, '%'],
  ['aberration', 'Colour aberration', 0, 100, 1, '%'],
  ['near', 'Foreground blur', 0, 200, 1, '%'],
  ['far', 'Background blur', 0, 200, 1, '%'],
  ['width', 'Focus tolerance', 0, 20, 1, '%'],
]
function range(label, min, max, step, value, unit) {
  const wrap = document.createElement('label'),
    input = document.createElement('input'),
    readout = document.createElement('output')
  wrap.className = 'range'
  wrap.append(label, readout, input)
  Object.assign(input, { type: 'range', min, max, step, value })
  input.setAttribute('aria-label', label)
  input.oninput = () => (readout.textContent = input.value + unit)
  input.oninput()
  return { input, wrap }
}
for (const [key, title, min, max, step, unit] of definitions) {
  let input, wrap
  if (Array.isArray(min)) {
    wrap = document.createElement('label')
    input = document.createElement('select')
    wrap.append(title, input)
    min.forEach((v, i) => input.add(new Option(max ? max(v) : v, max ? v : i)))
    $('lens-choices').append(wrap)
  } else {
    ;({ input, wrap } = range(title, min, max, step, defaults[key], unit))
    $(key === 'blur' ? 'lens-main' : 'lens-extra').append(wrap)
    input.addEventListener('input', () => {
      if (history) draw({ ...state(), [key]: +input.value }, true)
    })
  }
  input.id = key
  controls[key] = input
  input.value = defaults[key]
  input.onchange = () => commit({ [key]: +input.value })
}
const tools = {
  protect: 'Protect',
  blur: 'Blur brush',
  depth: 'Paint depth',
  lasso: 'Protect lasso',
  object: 'Select object',
  glass: 'Glass matte',
}
for (const [name, title] of Object.entries(tools)) {
  const b = document.createElement('button')
  b.dataset.tool = name
  b.textContent = title
  b.onclick = () => setTool(name)
  $('tools').append(b)
}
function radius() {
  const limit = Math.min(160, Math.max(12, (source?.width || 1600) / 25))
  return Math.round(Math.pow(2 * limit, +$('brush').value / 100)) * 0.5
}
function updateBrush() {
  $('size-value').textContent = radius() === 0.5 ? '1 px diameter' : radius() + ' px'
  for (const id of ['feather', 'depthValue', 'glass', 'threshold'])
    $(id).previousElementSibling.textContent = $(id).value + '%'
}
for (const input of all('#brush-controls input')) input.oninput = updateBrush
function setTool(next) {
  tool = next
  workspace.resetTool()
  for (const btn of all('[data-tool]')) pressed(btn, btn.dataset.tool === tool)
  pressed($('multi'), tool === 'multi')
  pressed($('detail'), tool === 'detail')
  $('size-label').hidden = !['protect', 'blur', 'depth'].includes(tool)
  $('soft-label').hidden = tool === 'object'
  $('depth-label').hidden = tool !== 'depth'
  $('glass-label').hidden = tool !== 'glass'
  $('threshold-label').hidden = tool !== 'object'
  $('edge').parentElement.hidden = tool === 'object'
  const text = {
    protect: 'Paint areas to keep sharp.',
    blur: 'Paint to defocus and remove protection.',
    depth: 'Paint relative depth. White is near.',
    lasso: 'Trace a closed outline to protect it.',
    glass: 'Outline glass. Bright highlights stay sharper than the transmitted background.',
    object: 'Tap a subject to select and protect it.',
    multi: 'Tap to add up to four extra focus planes.',
    focus: 'Tap to focus',
    detail: 'Tap a small subject for a magnified depth pass.',
  }[tool]
  $('help').textContent = text
  if (history) status(text)
}
function setMode(next) {
  mode = mode === next ? 0 : next
  if (mode === 4 && !state().layers.some((l) => l.kind === 'fill' && !l.hidden)) mode = 0
  $('legend').hidden = mode !== 2
  for (const b of all('[data-mode]')) pressed(b, +b.dataset.mode === mode)
  draw()
}
all('[data-mode]').forEach((b) => (b.onclick = () => setMode(+b.dataset.mode)))
all('[data-panel]').forEach(
  (b) =>
    (b.onclick = () => {
      all('[data-panel]').forEach((other) => {
        pressed(other, b === other)
        $(other.dataset.panel).hidden = b !== other
      })
      setTool(b.dataset.panel === 'brush-panel' ? 'protect' : 'focus')
      if (history) setMode(0)
    }),
)
function draw(options, fast = false) {
  if (!history || !source) return
  renderOpt = options
  cancelAnimationFrame(request)
  request = requestAnimationFrame(() => {
    if (!history || !workspace.data || action) return
    try {
      const { image, region } = workspace.data,
        s = renderOpt || state()
      const layers = s.layers
      if (!cache || cache.image !== image || cache.layers !== layers) {
        cache = { image, layers, buffer: edits(layers, region, image) }
      }
      // Reuse the committed composite while painting. Never replay AI mattes on pointer moves.
      const buffer = draft ? edits([draft], region, image, cache.buffer) : cache.buffer
      if (!renderer || renderer.gl.isContextLost()) renderer = new Optics()
      workspace.paint(
        renderer.draw(image, packed, buffer, region, fast ? { ...s, quality: 12 } : s, mode),
      )
    } catch (e) {
      status(message(e))
    }
  })
}
function refresh() {
  const ready = !!history && !busy
  $('editor').disabled = $('compare').disabled = $('save').disabled = !ready
  $('new').disabled = $('projects').disabled = $('choose').disabled = busy
  $('undo').disabled = !ready || !history.past.length
  $('redo').disabled = !ready || !history.future.length
  $('project-form').hidden = !ready
  $('dimensions').textContent = source ? source.width + ' × ' + source.height : ''
  if (!history) {
    $('count').textContent = '0'
    $('layers').replaceChildren()
    $('engine').textContent = ''
    $('legend').hidden = true
    return
  }
  const s = state()
  for (const [k, control] of Object.entries(controls)) {
    control.value = s[k]
    control.oninput?.()
  }
  $('blades').parentElement.hidden = s.shape !== 4
  $('rotation').parentElement.hidden = ![1, 4].includes(s.shape)
  $('planes').textContent = s.extra.length
    ? '1 primary · ' + s.extra.length + ' extra focus planes'
    : 'Tap to focus. Pinch to zoom or pan with two fingers.'
  $('clear-focus').disabled = !s.extra.length
  $('count').textContent = s.layers.length
  $('retry-depth').hidden = analysis.models !== 0
  $('engine').textContent =
    analysis.models === 0
      ? 'Automatic depth stopped. Use Paint depth or retry with one local model.'
      : analysis.models === 2
        ? 'Two depth models · ' + analysis.backend + '. Confidence shows agreement between predictions.'
        : 'Single model fallback. Confidence unavailable.'
  $('plate').disabled = !s.layers.some((l) => l.kind === 'fill' && !l.hidden)
  if (mode === 4 && $('plate').disabled) setMode(0)
  layerList()
  updateBrush()
  draw()
}
function commit(change) {
  if (!history || busy) return
  history.commit({ ...state(), ...change })
  refresh()
}
function add(layer) {
  commit({ layers: [...state().layers, { opacity: 1, ...layer }] })
}
function layerList() {
  const list = $('layers'),
    layers = state().layers
  list.replaceChildren()
  if (!layers.length) list.textContent = 'Brush strokes, selections and AI edits appear here.'
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i],
      row = document.createElement('div'),
      wrap = document.createElement('div')
    wrap.className = 'layer'
    row.className = 'row'
    const update = (values) => layers.map((l, j) => (i === j ? { ...l, ...values } : l))
    function button(text, title, fn, disabled = false) {
      const b = document.createElement('button')
      b.textContent = text
      b.title = title
      b.setAttribute('aria-label', title)
      b.onclick = fn
      b.disabled = disabled
      row.append(b)
    }
    const name = labels[layer.kind] + ' ' + (i + 1)
    const label = document.createElement('strong')
    label.textContent = name
    row.append(label)
    button(layer.hidden ? 'Show' : 'Hide', 'Toggle ' + name, () =>
      commit({ layers: update({ hidden: !layer.hidden }) }),
    )
    for (const delta of [1, -1])
      button(
        delta === 1 ? '↑' : '↓',
        'Move ' + name + (delta === 1 ? ' up' : ' down'),
        () => {
          const next = layers.slice()
          next.splice(i, 1)
          next.splice(i + delta, 0, layer)
          commit({ layers: next })
        },
        !layers[i + delta],
      )
    button('×', 'Delete ' + name, () => commit({ layers: layers.filter((_, index) => i !== index) }))
    const alpha = range('Opacity', 0, 100, 1, layer.opacity * 100, '%')
    alpha.input.addEventListener('input', () =>
      draw({ ...state(), layers: update({ opacity: alpha.input.value / 100 }) }, true),
    )
    alpha.input.onchange = () => commit({ layers: update({ opacity: alpha.input.value / 100 }) })
    wrap.append(row, alpha.wrap)
    list.append(wrap)
  }
}
for (const key of ['undo', 'redo'])
  $(key).onclick = () => {
    history[key]()
    refresh()
  }
$('multi').onclick = () => setTool(tool === 'multi' ? 'focus' : 'multi')
$('detail').onclick = () => setTool(tool === 'detail' ? 'focus' : 'detail')
$('clear-focus').onclick = () => commit({ extra: [] })
$('smart').onclick = () => {
  commit({ focus: smartFocus(analysis.depth), extra: [] })
  setMode(0)
  setTool('focus')
}
async function task(fn) {
  if (busy) return
  busy = true
  refresh()
  try {
    const layer = await fn()
    if (layer) {
      busy = false
      add(layer)
      setMode(0)
      status(labels[layer.kind] + ' layer added')
    }
  } catch (e) {
    status(message(e))
  } finally {
    busy = false
    refresh()
  }
}
function gesture(type, p) {
  if (!history || busy) return
  if (type === 'cancel') {
    draft = null
    draw()
    return
  }
  const polygon = ['lasso', 'glass'].includes(tool)
  if (type === 'start' && tools[tool] && tool !== 'object') {
    const value =
      tool === 'depth'
        ? +$('depthValue').value / 100
        : tool === 'glass'
          ? +$('glass').value / 100
          : state().focus > 0.5
            ? 0
            : 1
    draft = {
      kind: tool,
      points: [],
      radius: radius(),
      feather: +$('feather').value / 100,
      value,
      edge: $('edge').checked,
    }
  }
  if (draft) {
    const point =
      draft.radius === 0.5 && !polygon
        ? p.map((v, i) => {
            const dim = i ? source.height : source.width
            return (Math.min(dim - 1, Math.floor(v * dim)) + 0.5) / dim
          })
        : p
    draft.points.push(point)
    if (type !== 'end') {
      workspace.guide(draft.points, draft.radius, polygon)
      if (!polygon) draw(null, true)
      return
    }
    const layer = draft
    draft = null
    if (polygon && layer.points.length < 4) {
      status('Draw around the subject to make a selection.')
      draw()
      return
    }
    if (polygon && layer.edge) layer.points = snap(layer.points, workspace.preview, 4)
    add(layer)
    return
  }
  if (type !== 'end') return
  if (tool === 'detail') {
    return task(async () => {
      status('Resolving fine depth…')
      const size = Math.min(
        1024,
        Math.max(96, Math.round(Math.min(source.width, source.height) * 0.3)),
        source.width,
        source.height,
      )
      const x = clamp(Math.round(p[0] * source.width - size / 2), 0, source.width - size),
        y = clamp(Math.round(p[1] * source.height - size / 2), 0, source.height - size)
      return detail(
        await source.read(x, y, size, size),
        { x: x / source.width, y: y / source.height, w: size / source.width, h: size / source.height },
        analysis.depth,
      )
    })
  }
  if (tool === 'object') {
    add(selectObject(workspace.preview, analysis.depth, p, +$('threshold').value / 100))
    if (mode !== 3) setMode(3)
    return
  }
  const z = focusAt(p)
  if (tool === 'multi') {
    if (state().extra.length >= 4) {
      status('Four extra planes selected. Clear them to start again.')
      return
    }
    commit({ extra: [...state().extra, z] })
  } else commit({ focus: z, extra: [] })
  setMode(0)
  status('Focus set · ' + Math.round(100 * z) + '% near')
}
function focusAt([x, y]) {
  let depth = sample(analysis.depth, 448, 448, x, y)
  if (cache?.image === workspace.data.image) {
    const { image, region: r } = workspace.data
    const ix = clamp(Math.floor(((x * r.width - r.left) * image.width) / r.w), 0, image.width - 1),
      iy = clamp(Math.floor(((y * r.height - r.top) * image.height) / r.h), 0, image.height - 1)
    const k = 4 * (iy * image.width + ix)
    depth += ((cache.buffer[k] / 255 - depth) * cache.buffer[k + 1]) / 255
  }
  return depth
}
$('portrait').onclick = () =>
  task(async () => {
    status('Refining hair and portrait edges…')
    const { values } = await prediction(source.preview, 'portrait')
    return { kind: 'portrait', map: values, width: 512, height: 512 }
  })
$('fill').onclick = () =>
  task(async () => {
    status('Reconstructing the background…')
    const { preview, width, height } = source
    const scale = Math.min(1, 768 / Math.max(preview.width, preview.height))
    const c = canvas(
      Math.max(1, Math.round(preview.width * scale)),
      Math.max(1, Math.round(preview.height * scale)),
    )
    const ctx = c.getContext('2d')
    ctx.drawImage(preview, 0, 0, c.width, c.height)
    const data = edits(state().layers, frame(width, height), ctx.getImageData(0, 0, c.width, c.height))
    return reconstruct(c, {
      width: c.width,
      height: c.height,
      data: Float32Array.from(
        { length: c.width * c.height },
        (_, i) => Math.max(data[4 * i + 2], data[4 * i + 3]) / 255,
      ),
    })
  })

$('retry-depth').onclick = () =>
  task(async () => {
    const next = await estimate(source.preview, status, true)
    analysis = next
    packed = packPrediction(analysis)
    cache = null
    history.commit({ ...state(), focus: smartFocus(analysis.depth) })
    status('Depth ready · compatibility mode')
  })

function load(file, projectData) {
  return task(async () => {
    status('Opening image…')
    history = null
    analysis = null
    packed = null
    cache = null
    draft = null
    project = ''
    renderer?.dispose()
    renderer = null
    workspace.set(null)
    source?.close()
    source = null
    refresh()
    source = await openPhoto(file)
    workspace.set(source)
    try {
      analysis = projectData?.estimate || (await estimate(source.preview, status))
    } catch (error) {
      if (!android) throw error
      // Avoid immediately starting another large runtime after a memory-related failure.
      analysis = {
        models: 0,
        depth: new Float32Array(448 * 448).fill(0.5),
        confidence: new Float32Array(448 * 448),
      }
    }
    packed = packPrediction(analysis)
    history = new History(
      projectData?.state || { ...defaults, focus: smartFocus(analysis.depth), layers: [] },
      projectData?.history,
    )
    project = projectData?.name || ''
    setTool('focus')
    setMode(0)
    all('[data-panel]')[0].click()
    status(
      analysis.models === 0
        ? 'AI stopped · Edit manually or retry in Depth'
        : project
          ? 'Opened ' + project
          : 'Tap to focus · ' + analysis.models + ' depth model' + (analysis.models === 1 ? '' : 's'),
    )
  })
}
$('choose').onclick = $('new').onclick = () => $('file').click()
$('file').onchange = () => {
  const file = $('file').files[0]
  $('file').value = ''
  if (file) void load(file)
}
all('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()))
async function list() {
  const root = $('saved')
  root.replaceChildren()
  try {
    const names = await projects.list()
    if (!names.length) root.textContent = 'No saved projects yet.'
    for (const name of names) {
      const row = document.createElement('div'),
        open = document.createElement('button'),
        remove = document.createElement('button')
      row.className = 'row saved'
      open.textContent = name
      remove.textContent = 'Delete'
      row.append(open, remove)
      root.append(row)
      open.onclick = async () => {
        try {
          const data = await projects.open(name)
          if (data?.version !== 1) throw Error('Unsupported or missing project')
          $('project-dialog').close()
          await load(data.file, data)
        } catch (e) {
          $('project-status').textContent = message(e)
        }
      }
      remove.onclick = async () => {
        if (confirm('Delete “' + name + '” from this device?')) {
          try {
            await projects.remove(name)
            await list()
          } catch (e) {
            $('project-status').textContent = message(e)
          }
        }
      }
    }
  } catch (e) {
    $('project-status').textContent = message(e)
  }
}
$('projects').onclick = $('save-project').onclick = () => {
  $('name').value = project || source?.file.name?.replace(/\.[^.]*$/, '').slice(0, 60) || ''
  $('project-status').textContent = ''
  $('project-dialog').showModal()
  void list()
}
$('project-form').onsubmit = async (e) => {
  e.preventDefault()
  const name = $('name').value.trim()
  if (!name || !history) {
    $('project-status').textContent = 'Enter a project name.'
    return
  }
  const submit = e.submitter
  submit.disabled = true
  try {
    if ((await projects.list()).includes(name) && !confirm('Replace saved project “' + name + '”?'))
      return
    await projects.save(name, source.file, analysis, history)
    project = name
    $('project-status').textContent = 'Saved on this device'
    await list()
  } catch (err) {
    $('project-status').textContent = message(err)
  } finally {
    submit.disabled = false
  }
}
$('save').onclick = () => {
  const large = source.width * source.height > 24000000
  $('format').disabled = large
  if (large) $('format').value = 'png'
  $('share').hidden = !android
  $('download').textContent = android ? 'Save to gallery' : 'Download'
  $('export-info').textContent =
    source.width +
    ' × ' +
    source.height +
    ' · ' +
    (large ? 'Full resolution requires streamed PNG on Android.' : 'Original resolution')
  $('export-status').textContent = ''
  $('export-dialog').showModal()
}
$('export-dialog').oncancel = (e) => {
  if (action) {
    e.preventDefault()
    action.abort()
  }
}
$('cancel').onclick = () => action?.abort()
$('download').onclick = $('share').onclick = async (e) => {
  if (action || !history) return
  const share = e.currentTarget === $('share')
  action = new AbortController()
  const output = $('export-status')
  output.textContent = 'Preparing tiles…'
  $('close-export').disabled = true
  $('cancel').hidden = $('progress').hidden = false
  $('progress').value = 0
  $('download').hidden = $('share').hidden = true
  $('format').disabled = true
  try {
    renderer ??= new Optics()
    output.textContent = await exportPhoto(
      source,
      packed,
      state(),
      renderer,
      $('format').value,
      share,
      (f) => {
        $('progress').value = f
        output.textContent = f === 1 ? 'Encoding…' : 'Rendering · ' + Math.round(f * 100) + '%'
      },
      action.signal,
    )
  } catch (err) {
    output.textContent = action.signal.aborted ? 'Export cancelled' : message(err)
  } finally {
    action = null
    $('close-export').disabled = false
    $('cancel').hidden = $('progress').hidden = true
    $('download').hidden = false
    $('share').hidden = !android
    $('format').disabled = source.width * source.height > 24000000
    draw()
  }
}
window.addEventListener('pagehide', (e) => {
  if (!e.persisted) {
    action?.abort()
    source?.close()
    renderer?.dispose()
    cancelAnimationFrame(request)
  }
})
refresh()
setTool('focus')
updateBrush()
