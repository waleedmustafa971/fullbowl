// End-to-end ledger lifecycle through the real webhook handler, with Stripe-signed events, against the real
// (Neon) database. Uses its own test pets and ids, and removes everything it created.
// Run: npx tsx --env-file=.env.test.local tests/lifecycle.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import Stripe from 'stripe'
import { sql } from '../api/_lib/server.js'

const SECRET = 'whsec_test_' + Math.random().toString(36).slice(2)
process.env.STRIPE_WEBHOOK_SECRET = SECRET
const { POST: webhook } = await import('../api/stripe-webhook.js')
const { markAdopted } = await import('../api/_lib/settle.js')

const T = `t${Date.now().toString(36)}`
const PET_A = `${T}a`.slice(0, 12), PET_B = `${T}b`.slice(0, 12)
const SUB = `sub_test_${T}`, SESS_ONCE = `cs_test_${T}once0000`, SESS_SUB = `cs_test_${T}subs0000`
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
let evn = 0

async function send(type: string, object: Record<string, unknown>, opts: { badSig?: boolean; id?: string } = {}) {
  const payload = JSON.stringify({ id: opts.id ?? `evt_${T}_${++evn}`, object: 'event', type, livemode: false, data: { object } })
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: opts.badSig ? SECRET + 'x' : SECRET })
  return webhook(new Request('http://localhost/api/stripe-webhook', { method: 'POST', body: payload, headers: { 'stripe-signature': header } }))
}
const donations = () => sql`SELECT pet_id, mode, amount_sen, match_sen, status FROM donations
  WHERE stripe_session LIKE ${'%' + T + '%'} ORDER BY id`

const [pool0] = await sql`SELECT id, spent_sen FROM match_pools WHERE active ORDER BY id LIMIT 1`
const arm0 = await sql`SELECT arm, impressions, conversions, revenue_sen FROM ask_arms WHERE arm = 'a20-50-100'`
try {
  // Two test pets with the highest risk in the catalogue, so rollover picks PET_B deterministically.
  await sql`INSERT INTO pets (id, name, long_stay, goal_sen) VALUES (${PET_A}, 'Test A', 0.9999, 50000), (${PET_B}, 'Test B', 0.9998, 50000)`

  // 1. Forged signature is rejected, nothing recorded.
  const forged = await send('checkout.session.completed', { id: SESS_ONCE, payment_status: 'paid', metadata: {} }, { badSig: true })
  assert.equal(forged.status, 400)

  // 2. Donor paid and closed the tab, AND our pending-row insert was lost: the webhook alone rebuilds and settles it.
  const once = { id: SESS_ONCE, payment_status: 'paid', mode: 'payment', subscription: null,
    metadata: { petId: PET_A, mode: 'once', amountSen: '3000', tipSen: '300', arm: 'a20-50-100' } }
  assert.equal((await send('checkout.session.completed', once)).status, 200)
  // 3. Stripe retries the same event: acknowledged, no double booking.
  const dup = await send('checkout.session.completed', once, { id: `evt_${T}_${evn}` })
  assert.equal((await dup.json()).duplicate, true)
  let rows = await donations()
  assert.deepEqual(rows.map((r) => [r.pet_id, r.mode, r.amount_sen, r.match_sen, r.status]), [[PET_A, 'once', 3000, 3000, 'paid']])

  // 4. Monthly sponsorship for PET_A: first month settles and starts the sponsorship (matched once).
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session) VALUES (${PET_A}, 'monthly', 2000, 0, ${SESS_SUB})`
  await send('checkout.session.completed', { id: SESS_SUB, payment_status: 'paid', mode: 'subscription', subscription: SUB,
    metadata: { petId: PET_A, mode: 'monthly', amountSen: '2000', tipSen: '0' } })
  const [sp] = await sql`SELECT pet_id, status FROM sponsorships WHERE subscription_id = ${SUB}`
  assert.deepEqual([sp.pet_id, sp.status], [PET_A, 'active'])

  // 5. Month 2 renews for PET_A (not matched); the first invoice (subscription_create) is not double-booked.
  await send('invoice.paid', { id: `in_${T}_1`, billing_reason: 'subscription_create', subscription: SUB })
  await send('invoice.paid', { id: `in_${T}_2`, billing_reason: 'subscription_cycle', subscription: SUB })

  // 6. PET_A is adopted: the sponsorship rolls over to PET_B; month 3 goes to PET_B.
  const adopted = await markAdopted(PET_A)
  assert.deepEqual(adopted, { adopted: true, rolledOver: 1 })
  assert.deepEqual(await markAdopted(PET_A), { adopted: false, rolledOver: 0 }) // idempotent
  await send('invoice.paid', { id: `in_${T}_3`, billing_reason: 'subscription_cycle', subscription: SUB })

  // 7. Donor cancels in the portal.
  await send('customer.subscription.deleted', { id: SUB })

  rows = await donations()
  assert.deepEqual(rows.map((r) => [r.pet_id, r.mode, r.amount_sen, r.match_sen]), [
    [PET_A, 'once', 3000, 3000],      // gift + 1:1 match
    [PET_A, 'monthly', 2000, 2000],   // first month + match
    [PET_A, 'monthly', 2000, 0],      // renewal, before adoption
    [PET_B, 'monthly', 2000, 0],      // renewal after rollover
  ])
  const ev = await sql`SELECT kind, from_pet_id, to_pet_id FROM sponsorship_events WHERE subscription_id = ${SUB} ORDER BY id`
  assert.deepEqual(ev.map((e) => e.kind), ['started', 'renewed', 'rolled_over', 'renewed', 'cancelled'])
  assert.deepEqual([ev[2].from_pet_id, ev[2].to_pet_id], [PET_A, PET_B])
  const [end] = await sql`SELECT status FROM sponsorships WHERE subscription_id = ${SUB}`
  assert.equal(end.status, 'cancelled')
  const [pool1] = await sql`SELECT spent_sen FROM match_pools WHERE id = ${pool0.id}`
  assert.equal(pool1.spent_sen - pool0.spent_sen, 5000, 'pool charged for the one-time gift and first month only')

  console.log('PASS lifecycle: forged signature rejected; webhook-only settlement; retry dedup; sponsorship start, ' +
    'renewal, adoption rollover, post-rollover renewal, cancellation; match pool accounting')
} finally {
  await sql`DELETE FROM sponsorship_events WHERE subscription_id = ${SUB}`
  await sql`DELETE FROM sponsorships WHERE subscription_id = ${SUB}`
  await sql`DELETE FROM donations WHERE stripe_session LIKE ${'%' + T + '%'}`
  await sql`DELETE FROM stripe_events WHERE id LIKE ${'evt_' + T + '%'}`
  await sql`DELETE FROM ask_arms WHERE arm = 'a20-50-100'`
  for (const a of arm0) await sql`INSERT INTO ask_arms (arm, impressions, conversions, revenue_sen) VALUES (${a.arm}, ${a.impressions}, ${a.conversions}, ${a.revenue_sen})`
  await sql`DELETE FROM pets WHERE id IN (${PET_A}, ${PET_B})`
  await sql`UPDATE match_pools SET spent_sen = ${pool0.spent_sen} WHERE id = ${pool0.id}`
}
