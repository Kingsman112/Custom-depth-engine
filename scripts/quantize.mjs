import proto from 'onnx-proto'
const { onnx } = proto

// Symmetric INT8, one scale per output channel. Keep biases, filters and activations in FP32.
// DequantizeLinear lets ORT choose supported kernels or fold constants at load time.
export function quantize(input) {
  const model = onnx.ModelProto.decode(input),
    graph = model.graph
  const dequantize = [],
    extra = []
  for (const t of graph.initializer) {
    if (
      t.dataType !== 1 ||
      t.dims.length !== 4 ||
      t.rawData.length < 16384 ||
      !t.name.endsWith('.weight')
    )
      continue
    const channels = Number(t.dims[0]),
      values = t.rawData.length / 4,
      per = values / channels
    const src = new DataView(t.rawData.buffer, t.rawData.byteOffset, t.rawData.length)
    const scales = new Float32Array(channels),
      weights = new Int8Array(values)
    const name = t.name
    for (let c = 0; c < channels; c++) {
      const first = c * per,
        end = first + per
      let high = 0
      for (let j = first; j < end; j++) high = Math.max(high, Math.abs(src.getFloat32(j * 4, true)))
      scales[c] = high > 0 ? high / 127 : 1
      for (let j = first; j < end; j++) weights[j] = Math.round(src.getFloat32(j * 4, true) / scales[c])
    }
    t.name = name + '.int8'
    t.dataType = 3
    t.rawData = new Uint8Array(weights.buffer)
    const scale = name + '.scale',
      zero = name + '.zero'
    extra.push(
      { name: scale, dataType: 1, dims: [channels], rawData: new Uint8Array(scales.buffer) },
      { name: zero, dataType: 3, dims: [channels], rawData: new Uint8Array(channels) },
    )
    dequantize.push({
      name: name + '.expand',
      opType: 'DequantizeLinear',
      input: [t.name, scale, zero],
      output: [name],
      attribute: [{ name: 'axis', type: 2, i: 0 }],
    })
  }
  if (!dequantize.length) throw Error('No MI-GAN weights matched')
  graph.node.unshift(...dequantize)
  graph.initializer.push(...extra)
  const output = onnx.ModelProto.encode(model).finish()
  console.log(
    'MI-GAN weights quantized:',
    dequantize.length,
    'tensors,',
    input.length,
    'to',
    output.length,
    'bytes',
  )
  return output
}
