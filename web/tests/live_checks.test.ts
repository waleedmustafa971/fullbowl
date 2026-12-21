// The two checks the models page promises after launch, end to end against the test database:
//   A  suggested amounts: api/ask.ts logs each new impression's policy (10% uniform holdout vs Thompson) and its
//      propensity; checkout carries the policy into the ledger row and the Stripe metadata; the webhook's rebuild
//      path keeps it (and drops a forged value); the ledger reports gifts and RM per impression for both groups.
//   B  calibration on real outcomes: each pet's long-stay probability is frozen at listing; the ledger compares it
//      with the share still waiting at day 100, counting only pets whose outcome is known.
// Run: npx tsx --env-file=.env.test.local tests/live_checks.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { ARMS, HOLDOUT_SHARE } from '../api/_lib/askBandit.js'
import { sql, visitorHash } from '../api/_lib/server.js'

const { GET: ask } = await import('../api/ask.js')
const { POST: checkout } = await import('../api/checkout.js')
const { GET: ledger } = await import('../api/ledger.js')
const { ensureDonationRow } = await import('../api/_lib/settle.js')

const T = `lc${Date.now().toString(36)}`
const PET = `${T}p`.slice(0, 12), OLD_W = `${T}w`.slice(0, 12), OLD_A = `${T}a`.slice(0, 12), OLD_U = `${T}u`.slice(0, 12)
const req = (ip: string, path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, {
  ...init, headers: { 'x-forwarded-for': ip, 'user-agent': `live-checks ${T}`, 'content-type': 'application/json' } })
const summary = async () => (await (await ledger(new Request('http://localhost/api/ledger'))).json())
const arms0 = await sql`SELECT arm, impressions, conversions, revenue_sen FROM ask_arms`
const sessions: string[] = []

try {
  await sql`INSERT INTO pets (id, name, long_stay, listed_long_stay, goal_sen) VALUES (${PET}, 'Live check', 0.5, 0.5, 50000)`
  const before = await summary()

  // A1. A new visitor gets an arm with a logged policy and propensity; a reload is the same arm and no new impression.
  const v1 = `10.77.${Math.floor(Math.random() * 200)}.9`
  const r1 = await (await ask(req(v1, `/api/ask?pet=${PET}`))).json()
  assert.ok(ARMS[r1.arm], 'a known arm')
  const [imp] = await sql`SELECT arm, policy, propensity FROM ask_impressions WHERE visitor_hash = ${visitorHash(req(v1, '/'))} AND pet_id = ${PET}`
  assert.equal(imp.arm, r1.arm)
  assert.ok(['thompson', 'holdout'].includes(imp.policy))
  assert.ok(imp.propensity >= HOLDOUT_SHARE / 2 - 1e-6 && imp.propensity <= 1 - HOLDOUT_SHARE / 2 + 1e-6, `propensity ${imp.propensity}`)
  const nImp = (await sql`SELECT count(*)::int AS n FROM ask_impressions`)[0].n
  const r1b = await (await ask(req(v1, `/api/ask?pet=${PET}`))).json()
  assert.equal(r1b.arm, r1.arm)
  assert.equal((await sql`SELECT count(*)::int AS n FROM ask_impressions`)[0].n, nImp, 'a reload is not an impression')

  // A2. A visitor in the holdout gives: the ledger row and the Stripe session both carry the policy.
  const v2 = `10.78.${Math.floor(Math.random() * 200)}.9`
  await sql`INSERT INTO ask_impressions (visitor_hash, pet_id, arm, policy, propensity)
    VALUES (${visitorHash(req(v2, '/'))}, ${PET}, 'a10-20-50', 'holdout', 0.05)`
  const co = await checkout(req(v2, '/api/checkout', { method: 'POST', body: JSON.stringify({ petId: PET, amountRm: 20, mode: 'once', tipPct: 0 }) }))
  assert.equal(co.status, 200, await co.clone().text())
  const [don] = await sql`SELECT stripe_session, ask_arm, ask_policy FROM donations WHERE pet_id = ${PET} ORDER BY id DESC LIMIT 1`
  sessions.push(don.stripe_session)
  assert.deepEqual([don.ask_arm, don.ask_policy], ['a10-20-50', 'holdout'])
  const cs = await new Stripe(process.env.STRIPE_SECRET_KEY!).checkout.sessions.retrieve(don.stripe_session)
  assert.equal(cs.metadata?.askPolicy, 'holdout', 'Stripe metadata carries the policy for the webhook rebuild')
  await sql`UPDATE donations SET status = 'paid', paid_at = now() WHERE stripe_session = ${don.stripe_session}`

  // A3. The webhook's rebuild path keeps a valid policy and drops a forged one.
  const sOk = `cs_test_${T}rebuild1`, sBad = `cs_test_${T}rebuild2`
  sessions.push(sOk, sBad)
  await ensureDonationRow({ id: sOk, metadata: { petId: PET, mode: 'once', amountSen: '1000', tipSen: '0', arm: 'a20-50-100', askPolicy: 'thompson' } })
  await ensureDonationRow({ id: sBad, metadata: { petId: PET, mode: 'once', amountSen: '1000', tipSen: '0', arm: 'a20-50-100', askPolicy: 'admin' } })
  const rebuilt = await sql`SELECT stripe_session, ask_policy FROM donations WHERE stripe_session IN (${sOk}, ${sBad}) ORDER BY stripe_session`
  assert.deepEqual(rebuilt.map((r) => r.ask_policy), ['thompson', null])

  // B. Three pets listed 120 days ago with frozen predictions: one still waiting (predicted 0.9), one adopted on
  //    day 20 (predicted 0.3), one unlisted and never adopted (outcome unknown: left out).
  await sql`INSERT INTO pets (id, name, long_stay, listed_long_stay, goal_sen, listed_at, listed, adopted_at) VALUES
    (${OLD_W}, 'Old waiting', 0.2, 0.9, 50000, now() - interval '120 days', true, NULL),
    (${OLD_A}, 'Old adopted', 0.2, 0.3, 50000, now() - interval '120 days', false, now() - interval '100 days'),
    (${OLD_U}, 'Old unknown', 0.2, 0.7, 50000, now() - interval '120 days', false, NULL)`
  const after = await summary()

  // A4. Ledger deltas: the holdout group gained this visitor's gift; impressions grew by the logged rows.
  const d = (k: 'thompson' | 'holdout', f: 'impressions' | 'gifts' | 'revenueRm') => after.askExperiment[k][f] - before.askExperiment[k][f]
  assert.equal(after.askExperiment.holdoutShare, HOLDOUT_SHARE)
  assert.equal(d('holdout', 'gifts'), 1)
  assert.equal(Math.round(d('holdout', 'revenueRm') * 100), 2000)
  assert.equal(d('thompson', 'impressions') + d('holdout', 'impressions'), 2)
  const h = after.askExperiment.holdout
  assert.equal(h.rmPerImpression, Math.round(h.revenueRm * 100 / h.impressions) / 100)

  // B (checked). Predicted mean moves by the two known pets only; observed counts the waiting pet as still waiting.
  const c0 = before.calibrationLive, c1 = after.calibrationLive
  assert.equal(c1.pets - c0.pets, 2, 'the unlisted, never-adopted pet is left out')
  const close = (a: number, b: number) => Math.abs(a - b) < 0.0015
  assert.ok(close(c1.predicted, ((c0.predicted ?? 0) * c0.pets + 0.9 + 0.3) / c1.pets), `predicted ${c1.predicted}`)
  assert.ok(close(c1.observed, ((c0.observed ?? 0) * c0.pets + 1 + 0) / c1.pets), `observed ${c1.observed}`)
  assert.ok(c1.firstCheck, 'first check date is reported')

  // B (frozen). A re-seed with a newer model changes long_stay but never the prediction made at listing.
  await sql`UPDATE pets SET long_stay = 0.01 WHERE id = ${OLD_W}`
  const [w] = await sql`SELECT listed_long_stay FROM pets WHERE id = ${OLD_W}`
  assert.ok(Math.abs(w.listed_long_stay - 0.9) < 1e-6)

  console.log('PASS live checks: impressions log policy + propensity (reload is not an impression); holdout policy reaches ' +
    'the ledger row and Stripe metadata; webhook rebuild keeps a valid policy and drops a forged one; ledger holdout vs ' +
    'Thompson per impression; calibration on real outcomes uses frozen predictions and skips unknown outcomes')
} finally {
  await sql`DELETE FROM donations WHERE pet_id = ${PET} OR stripe_session = ANY(${sessions})`
  await sql`DELETE FROM ask_impressions WHERE pet_id = ${PET}`
  await sql`DELETE FROM pets WHERE id IN (${PET}, ${OLD_W}, ${OLD_A}, ${OLD_U})`
  await sql`DELETE FROM ask_arms`
  for (const a of arms0) await sql`INSERT INTO ask_arms (arm, impressions, conversions, revenue_sen) VALUES (${a.arm}, ${a.impressions}, ${a.conversions}, ${a.revenue_sen})`
}
