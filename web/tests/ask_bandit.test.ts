// The live ask policy (api/_lib/askBandit.ts) must behave like the one simulated in notebooks/m4_bandit_sim.py:
// its Beta sampler has the right moments, and for the same arm statistics it picks each arm with the same
// probability as the Python policy (fixture: tests/fixtures/bandit_choice.json). Run: npx tsx tests/ask_bandit.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { assignArm, chooseArm, HOLDOUT_SHARE, sampleBeta, thompsonProbabilities, type ArmStats } from '../api/_lib/askBandit.js'

// deterministic PRNG (mulberry32) so the test is reproducible
let s = 12345
const rand = () => { s = (s + 0x6d2b79f5) | 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }

for (const [a, b] of [[1, 1], [2, 9], [31, 471], [7, 2]]) {
  const n = 200_000
  let m = 0, m2 = 0
  for (let i = 0; i < n; i++) { const x = sampleBeta(a, b, rand); m += x; m2 += x * x }
  m /= n
  const v = m2 / n - m * m, mean = a / (a + b), variance = (a * b) / ((a + b) ** 2 * (a + b + 1))
  assert.ok(Math.abs(m - mean) < 4 * Math.sqrt(variance / n) + 1e-9, `Beta(${a},${b}) mean ${m} vs ${mean}`)
  assert.ok(Math.abs(v / variance - 1) < 0.02, `Beta(${a},${b}) variance ${v} vs ${variance}`)
}

const fx: { stats: ArmStats[]; p_high: number }[] =
  JSON.parse(readFileSync(new URL('./fixtures/bandit_choice.json', import.meta.url), 'utf8'))
let worst = 0
for (const f of fx) {
  const n = 100_000
  let high = 0
  for (let i = 0; i < n; i++) if (chooseArm(f.stats, rand) === 'a20-50-100') high++
  // both are Monte Carlo estimates (Python: 200k draws): allow 5 combined standard errors
  const se = Math.sqrt(f.p_high * (1 - f.p_high) * (1 / n + 1 / 200_000)) + 1e-4
  const gap = Math.abs(high / n - f.p_high)
  assert.ok(gap < 5 * se, `stats ${JSON.stringify(f.stats)}: TS ${high / n} vs Python ${f.p_high}`)
  worst = Math.max(worst, gap)
}
// The live policy (assignArm): 10% uniform holdout, and a logged propensity that makes inverse-propensity
// weighting unbiased: for every arm, the mean of 1[shown = arm] / propensity over many visitors is 1.
let worstIps = 0, holdFrac = 0
for (const f of fx) {
  const n = 20_000
  let hold = 0
  const w: Record<string, number> = { 'a10-20-50': 0, 'a20-50-100': 0 }
  for (let i = 0; i < n; i++) {
    const r = assignArm(f.stats, rand)
    assert.ok(r.propensity > 0 && r.propensity <= 1, `propensity ${r.propensity}`)
    assert.ok(r.propensity >= HOLDOUT_SHARE / 2 - 1e-9, 'the holdout keeps every arm at least 5% likely')
    if (r.policy === 'holdout') hold++
    w[r.arm] += 1 / r.propensity
  }
  holdFrac = hold / n
  assert.ok(Math.abs(holdFrac - HOLDOUT_SHARE) < 5 * Math.sqrt(HOLDOUT_SHARE * (1 - HOLDOUT_SHARE) / n), `holdout share ${holdFrac}`)
  for (const [arm, sum] of Object.entries(w)) {
    const gap = Math.abs(sum / n - 1)
    assert.ok(gap < 0.06, `IPS weight for ${arm} in ${JSON.stringify(f.stats)}: ${sum / n}`)
    worstIps = Math.max(worstIps, gap)
  }
  const pTs = thompsonProbabilities(f.stats, 50_000, rand)['a20-50-100']
  assert.ok(Math.abs(pTs - f.p_high) < 0.01, `thompsonProbabilities ${pTs} vs Python ${f.p_high}`)
}

console.log(`PASS ask bandit: Beta sampler moments; arm-choice probabilities match the simulated policy in ${fx.length} states (max gap ${worst.toFixed(4)}); 10% holdout; IPS weights unbiased (max gap ${worstIps.toFixed(3)})`)
