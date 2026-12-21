// The browser modules must reproduce the Python pipeline exactly on all held-out test pets:
//  gbm.ts (exported LightGBM)  vs  LightGBM predict_proba  (notebooks/m1_final.py)
//  careCost.ts                 vs  src/fullbowl/care_cost.py
// Fixtures: python tools/dump_parity_fixtures.py ; Run: npx tsx tests/parity.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { predictRaw, softmax, type GbmModel } from '../src/lib/gbm.js'
import { careGoal, type CareCosts } from '../src/lib/careCost.js'

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'))
const model: GbmModel = read('../public/models/need_engine.json')
const costs: CareCosts = read('../public/models/care_costs.json')
const fx = read('../../data/fixtures/parity.json')
assert.deepEqual(fx.features, model.features)

let maxDiff = 0
fx.X.forEach((row: (number | null)[], i: number) => {
  const p = softmax(predictRaw(model, row.map((v) => (v === null ? NaN : v))))
  p.forEach((v, k) => { maxDiff = Math.max(maxDiff, Math.abs(v - fx.proba[i][k])) })
})
assert.ok(maxDiff < 1e-9, `gbm.ts vs LightGBM max diff ${maxDiff}`)

const keys = ['Type', 'Gender', 'Quantity', 'Vaccinated', 'Dewormed', 'Sterilized', 'Health'] as const
let careMismatch = 0
fx.care_inputs.forEach((vals: number[], i: number) => {
  const pet = Object.fromEntries(keys.map((k, j) => [k, vals[j]])) as unknown as Parameters<typeof careGoal>[0]
  const g = careGoal(pet, fx.proba[i], costs), want = fx.care_goals[i]
  const same = g.goal === want.goal && g.food === want.food && g.expectedDays === want.expected_days &&
    g.extension === want.extension && JSON.stringify(g.items) === JSON.stringify(want.items)
  if (!same) careMismatch++
})
assert.equal(careMismatch, 0, `${careMismatch} care goals differ`)
console.log(`PASS parity: gbm.ts == LightGBM on ${fx.X.length} pets (max |dp| ${maxDiff.toExponential(1)}); careCost.ts == care_cost.py on all`)
