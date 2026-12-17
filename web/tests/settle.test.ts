// Integration test for api/_lib/settle.ts against the real (Neon) ledger. Cleans up after itself.
// Run: npx tsx --env-file=.env.test.local tests/settle.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { sql } from '../api/_lib/server.js'
import { settlePaid } from '../api/_lib/settle.js'

const tag = `cs_test_SELFTEST${Date.now()}`
const [pool0] = await sql`SELECT id, spent_sen FROM match_pools WHERE active ORDER BY id LIMIT 1`
const arm = `selftest-${Date.now()}`
try {
  // RM 20 gift -> 1:1 match of RM 20; RM 80 gift -> match capped at RM 50
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, ask_arm)
    VALUES ('selftest01', 'once', 2000, 200, ${tag + 'a'}, ${arm}), ('selftest01', 'monthly', 8000, 0, ${tag + 'b'}, null)`

  // Concurrent double-settle of the same session must pay out once.
  await Promise.all([settlePaid(tag + 'a'), settlePaid(tag + 'a'), settlePaid(tag + 'b')])
  await settlePaid(tag + 'a') // late retry, still a no-op

  const rows = await sql`SELECT stripe_session, status, match_sen, settle_after > now() AS held
    FROM donations WHERE stripe_session LIKE ${tag + '%'} ORDER BY stripe_session`
  assert.deepEqual(rows.map((r) => [r.status, r.match_sen, r.held]), [['paid', 2000, true], ['paid', 5000, true]])

  const [pool1] = await sql`SELECT spent_sen FROM match_pools WHERE id = ${pool0.id}`
  assert.equal(pool1.spent_sen - pool0.spent_sen, 7000, 'pool charged exactly once per gift')

  const [a] = await sql`SELECT impressions, conversions, revenue_sen FROM ask_arms WHERE arm = ${arm}`
  assert.deepEqual([Number(a.impressions), Number(a.conversions), Number(a.revenue_sen)], [1, 1, 2000], 'bandit arm updated once')
  console.log('PASS settle: idempotent under concurrency, 1:1 match, RM50 cap, 7-day hold, pool + bandit accounting')
} finally {
  await sql`DELETE FROM donations WHERE stripe_session LIKE ${tag + '%'}`
  await sql`DELETE FROM ask_arms WHERE arm = ${arm}`
  await sql`UPDATE match_pools SET spent_sen = ${pool0.spent_sen} WHERE id = ${pool0.id}`
}
