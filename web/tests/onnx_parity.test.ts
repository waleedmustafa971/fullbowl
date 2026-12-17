// Browser-runtime parity: onnxruntime-web (the WASM kernels the browser runs) vs Python onnxruntime (CPU) on
// the same preprocessed demo photos, end to end through the appeal / photo heads and the Need Engine.
// Writes the measured gaps to artifacts/browser_parity.json (shown on the "How the models work" page).
// Fixtures: python tools/dump_parity_fixtures.py ; Run: npx tsx tests/onnx_parity.test.ts
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import * as ort from 'onnxruntime-web'
import { predictRaw, softmax, type GbmModel } from '../src/lib/gbm.js'

const here = (p: string) => new URL(p, import.meta.url)
const read = (p: string) => JSON.parse(readFileSync(here(p), 'utf8'))
const fx = read('../../data/fixtures/onnx_parity.json')
const appeal = read('../public/models/appeal_head.json')
const photo = read('../public/models/need_photo_head.json')
const need: GbmModel = read('../public/models/need_engine.json')
const buf = readFileSync(here('../../data/fixtures/demo_tensors.f32'))
const T = new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4)
const [N, , H, W] = fx.shape as number[]
const per = 3 * H * W

ort.env.wasm.numThreads = 1
const model = readFileSync(here(`../public${appeal.onnx}`))
const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
const dot = (w: number[], x: Float32Array) => w.reduce((s, v, i) => s + v * x[i], 0)
const fa = need.features.indexOf('appeal'), fp = need.features.indexOf('photo_score')

let embMax = 0, appealMax = 0, longMax = 0, bandChanges = 0
const band = (p: number) => (p >= 0.5 ? 2 : p >= 0.3 ? 1 : 0)
for (let i = 0; i < N; i++) {
  const x = new ort.Tensor('float32', T.slice(i * per, (i + 1) * per), [1, 3, H, W])
  const out = await session.run({ pixel_values: x })
  const h = out.last_hidden_state.data as Float32Array
  const [, Tk, D] = out.last_hidden_state.dims as number[]
  const e = new Float32Array(2 * D)
  for (let d = 0; d < D; d++) {
    e[d] = h[d]
    let s = 0
    for (let t = 1; t < Tk; t++) s += h[t * D + d]
    e[D + d] = s / (Tk - 1)
  }
  for (let d = 0; d < 2 * D; d++) embMax = Math.max(embMax, Math.abs(e[d] - fx.emb[i][d]))
  const a = dot(appeal.w, e) + appeal.b, ps = dot(photo.w, e) + photo.b
  const row = (fx.x[i] as (number | null)[]).map((v) => (v === null ? NaN : v))
  appealMax = Math.max(appealMax, Math.abs(a - row[fa]))
  row[fa] = a; row[fp] = ps
  const long = softmax(predictRaw(need, row))[4]
  longMax = Math.max(longMax, Math.abs(long - fx.long[i]))
  if (band(long) !== band(fx.long[i])) bandChanges++
}
const result = {
  backbone: appeal.backbone, photos: N, runtime: `onnxruntime-web ${ort.env.versions.web} (wasm)`,
  embedding_max_abs_diff: embMax, appeal_max_abs_diff: appealMax,
  longstay_max_abs_diff_pp: 100 * longMax, risk_label_changes: bandChanges,
}
writeFileSync(here('../../artifacts/browser_parity.json'), JSON.stringify(result, null, 1))
assert.ok(embMax < 1e-3, `embedding gap ${embMax}`)
assert.ok(100 * longMax < 0.1, `long-stay gap ${100 * longMax} pp`)
assert.equal(bandChanges, 0)
console.log(`PASS onnx parity (${N} photos): embedding max ${embMax.toExponential(1)}, appeal max ${appealMax.toExponential(1)}, ` +
  `long-stay max ${(100 * longMax).toExponential(1)} pp, label changes ${bandChanges}`)
