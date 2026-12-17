// Crash-recovery paths of the ledger (api/_lib/settle.ts):
//   1. A rollover interrupted after the pet was marked adopted (sponsor still on the adopted pet) is finished by
//      calling markAdopted again, which then reports adopted: false (already adopted) and rolledOver: 1.
//   2. A paid session whose ledger row was lost is rebuilt from Stripe metadata and settled with its sponsorship,
//      start event and bandit conversion in the same transaction; replaying it changes nothing.
// Run: npx tsx --env-file=.env.test.local tests/resilience.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { sql } from '../api/_lib/server.js'
import { ensureDonationRow, markAdopted, settlePaid } from '../api/_lib/settle.js'

const T = `rs${Date.now().toString(36)}`
const A = `${T}a`.slice(0, 12), B = `${T}b`.slice(0, 12)
const SUB = `sub_test_${T}`, SESS = `cs_test_${T}lost00000`, ARM = `${T}-arm`
const [pool0] = await sql`SELECT id, spent_sen FROM match_pools WHERE active ORDER BY id LIMIT 1`
try {
  await sql`INSERT INTO pets (id, name, long_stay, goal_sen) VALUES (${A}, 'Res A', 0.99999, 50000), (${B}, 'Res B', 0.99998, 50000)`

  // 2. Lost row: only Stripe's metadata survives. Rebuild + settle (twice).
  const session = { id: SESS, metadata: { petId: A, mode: 'monthly', amountSen: '3000', tipSen: '0', arm: ARM } }
  for (let i = 0; i < 2; i++) { await ensureDonationRow(session); await settlePaid(SESS, SUB) }
  const [d] = await sql`SELECT status, match_sen FROM donations WHERE stripe_session = ${SESS}`
  assert.equal(d.status, 'paid')
  const [sp] = await sql`SELECT pet_id, status FROM sponsorships WHERE subscription_id = ${SUB}`
  assert.deepEqual([sp.pet_id, sp.status], [A, 'active'])
  const ev = await sql`SELECT kind FROM sponsorship_events WHERE subscription_id = ${SUB}`
  assert.deepEqual(ev.map((e) => e.kind), ['started'], 'one start event despite the replay')
  const [arm] = await sql`SELECT impressions, conversions, revenue_sen FROM ask_arms WHERE arm = ${ARM}`
  assert.deepEqual([Number(arm.impressions), Number(arm.conversions), Number(arm.revenue_sen)], [1, 1, 3000], 'one conversion')

  // 1. Interrupted rollover: the adoption was recorded but the sponsorship was never moved.
  await sql`UPDATE pets SET adopted_at = now() WHERE id = ${A}`
  const r = await markAdopted(A)
  assert.deepEqual(r, { adopted: false, rolledOver: 1 })
  const [moved] = await sql`SELECT pet_id FROM sponsorships WHERE subscription_id = ${SUB}`
  assert.notEqual(moved.pet_id, A, 'sponsor no longer on the adopted pet')
  assert.deepEqual(await markAdopted(A), { adopted: false, rolledOver: 0 }, 'nothing left to move')
  console.log('PASS resilience: interrupted rollover resumes on retry; a lost ledger row is rebuilt from Stripe metadata and ' +
    'settled once (sponsorship, start event, bandit conversion in one transaction)')
} finally {
  await sql`DELETE FROM sponsorship_events WHERE subscription_id = ${SUB}`
  await sql`DELETE FROM sponsorships WHERE subscription_id = ${SUB}`
  await sql`DELETE FROM donations WHERE stripe_session = ${SESS}`
  await sql`DELETE FROM ask_arms WHERE arm = ${ARM}`
  await sql`DELETE FROM pets WHERE id IN (${A}, ${B})`
  await sql`UPDATE match_pools SET spent_sen = ${pool0.spent_sen} WHERE id = ${pool0.id}`
}
