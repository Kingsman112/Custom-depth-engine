import * as ort from 'onnxruntime-web/wasm'
import { fuseDepth } from './depth-fusion.js'

ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1
ort.env.wasm.wasmPaths = Object.fromEntries(
  ['mjs', 'wasm'].map((ext) => [
    ext,
    new URL('/ort-wasm-simd-threaded.' + ext, self.location.origin).href,
  ]),
)
// A job owns its session. Releasing it keeps the four networks from staying resident together.
self.onmessage = async ({ data: { model, inputs } }) => {
  let session
  const feeds = {}
  let result
  try {
    if (model === 'fusion') {
      const { depth, confidence } = fuseDepth(inputs, [1.2, 1])
      self.postMessage({ depth, confidence }, [depth.buffer, confidence.buffer])
      return
    }
    session = await ort.InferenceSession.create('/' + model + '.onnx', { executionProviders: ['wasm'] })
    for (const [i, name] of session.inputNames.entries()) {
      const { data, dims } = inputs[name] ?? inputs[i]
      feeds[name] = new ort.Tensor(data instanceof Uint8Array ? 'uint8' : 'float32', data, dims)
    }
    result = await session.run(feeds)
    const output = result[session.outputNames[0]],
      data = output.data.slice()
    self.postMessage({ data, dims: output.dims }, [data.buffer])
  } catch (e) {
    self.postMessage({ error: String(e) })
  } finally {
    Object.values({ ...feeds, ...result }).forEach((t) => t.dispose())
    await session?.release()
  }
}
