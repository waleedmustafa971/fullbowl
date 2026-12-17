// The Abuse Shield's serving code (sessionFeatures.ts + abuse_shield.json through gbm.ts) must reproduce what it
// was trained on: the Python features and LightGBM scores, on 400 real sessions from the Zenodo raw logs.
// Fixtures: notebooks/m3_abuse_shield.py ; Run: npx tsx tests/session_parity.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { FEATURES, sessionFeatures, type Req } from '../api/_lib/sessionFeatures.js'
import { predictRaw, sigmoid, type GbmModel } from '../src/lib/gbm.js'

const fx: { reqs: Req[]; features: (number | null)[]; score: number }[] =
  JSON.parse(readFileSync(new URL('../../data/fixtures/session_parity.json', import.meta.url), 'utf8'))
const model: GbmModel = JSON.parse(readFileSync(new URL('../api/_lib/abuse_shield.json', import.meta.url), 'utf8'))
assert.deepEqual(model.features, [...FEATURES])

let fMax = 0, sMax = 0, nReq = 0
for (const s of fx) {
  const x = sessionFeatures(s.reqs)
  x.forEach((v, i) => {
    const py = s.features[i]
    if (py === null) assert.ok(Number.isNaN(v), `${FEATURES[i]}: TS ${v}, Python missing`)
    else fMax = Math.max(fMax, Math.abs(v - py) / Math.max(1, Math.abs(py)))
  })
  sMax = Math.max(sMax, Math.abs(sigmoid(predictRaw(model, x)[0]) - s.score))
  nReq += s.reqs.length
}
assert.ok(fMax < 1e-12, `feature gap ${fMax}`)
assert.ok(sMax < 1e-9, `score gap ${sMax}`)
console.log(`PASS session parity: ${fx.length} real sessions (${nReq.toLocaleString()} requests): features max rel diff ${fMax.toExponential(1)}, ` +
  `bot score max diff ${sMax.toExponential(1)}`)
