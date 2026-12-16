import { createHash } from 'node:crypto'
import { readFileSync, existsSync, mkdirSync, copyFileSync, renameSync, writeFileSync } from 'node:fs'
import { quantize } from './quantize.mjs'
import { execFileSync } from 'node:child_process'

const assets = {
  depth: [
    'https://raw.githubusercontent.com/Kingsman112/interactive-3d/7c30505fe012e6bf9dbdae4d1aca480a4d4600d5/public/depth.onnx',
    'fcf51f1b230362b28690bb9d1809bf0431f29cad20534e3f589bd7285547f20d',
  ],
  second: [
    'https://huggingface.co/Xenova/depth-anything-small-hf/resolve/2e942621ab9f2371c1df9eb223291b5ac31475e6/onnx/model_quantized.onnx',
    'e4e2ffe9b0396ebd4a0c09b855762b186aab338e79f76531b09777aafc91db84',
  ],
  portrait: [
    'https://huggingface.co/Xenova/modnet/resolve/fa2fa546052fba4c08921230a26cc69a333fca12/onnx/model_quantized.onnx',
    '92e49898c3e05a6d7a944fc67a8cb87c4aad754ffb6ebd949528c7d1105fee3a',
  ],
  fill: [
    'https://huggingface.co/andraniksargsyan/migan/resolve/406830d0fa60666da0071c342ad2fbc8f30c5c64/migan_pipeline_v2.onnx',
    '6f1f3530a1a2324b19752018ce756088b07973cda8d7d890034ace5c8a48c40b',
  ],
}
mkdirSync('public', { recursive: true })
mkdirSync('.models', { recursive: true })
const digest = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
for (const [name, [url, sha]] of Object.entries(assets)) {
  const file = name === 'fill' ? '.models/migan.onnx' : 'public/' + name + '.onnx'
  if (!existsSync(file) || digest(file) !== sha) {
    execFileSync(
      'curl',
      ['--fail', '--location', '--retry', '3', '--max-time', '300', '--output', file + '.part', url],
      { stdio: 'inherit' },
    )
    if (digest(file + '.part') !== sha) throw Error('Invalid checksum for ' + name)
    renameSync(file + '.part', file)
  }
  console.log(name, 'SHA-256 verified')
  if (name === 'fill') writeFileSync('public/fill.onnx', quantize(readFileSync(file)))
}
for (const ext of ['mjs', 'wasm']) {
  const file = 'ort-wasm-simd-threaded.' + ext
  copyFileSync('node_modules/onnxruntime-web/dist/' + file, 'public/' + file)
}
