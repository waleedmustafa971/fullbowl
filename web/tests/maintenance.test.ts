// Daily maintenance job (api/cron.ts): only Vercel Cron's bearer secret may run it; it expires abandoned
// checkouts, enforces request-log and pending-visit retention, and keeps everything recent.
// Run: npx tsx --env-file=.env.test.local tests/maintenance.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { sql } from '../api/_lib/server.js'

process.env.CRON_SECRET = 'test-cron-secret-' + Math.random().toString(36).slice(2)
const { GET: cron, RETENTION } = await import('../api/cron.js')
const T = `mt${Date.now().toString(36)}`
const call = (auth?: string) => cron(new Request('http://localhost/api/cron', { headers: auth ? { authorization: auth } : {} }))
const CARD = `${T}`.slice(0, 10).padEnd(10, 'x')
try {
  assert.equal((await call()).status, 401, 'no secret')
  assert.equal((await call('Bearer wrong')).status, 401, 'wrong secret')
  assert.equal((await call(`Bearer ${process.env.CRON_SECRET}x`)).status, 401, 'longer secret')

  await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session, created_at) VALUES
    ('mtpet', 'once', 500, ${`cs_test_${T}old`}, now() - make_interval(hours => ${RETENTION.pendingGiftHours + 1})),
    ('mtpet', 'once', 500, ${`cs_test_${T}new`}, now())`
  await sql`INSERT INTO request_log (session_hash, path, method, status, kind, ts) VALUES
    (${`${T}old`}, '/x', 'GET', 200, 'html', now() - make_interval(days => ${RETENTION.requestLogDays + 1})),
    (${`${T}new`}, '/x', 'GET', 200, 'html', now())`
  await sql`INSERT INTO share_cards (id, pet_id, sharer_hash) VALUES (${CARD}, 'mtpet', ${T})`
  await sql`INSERT INTO visits (card_id, visitor_hash, verdict, token, created_at) VALUES
    (${CARD}, ${`${T}a`}, 'pending', ${`${T}tokold`}, now() - make_interval(days => ${RETENTION.pendingVisitDays + 1})),
    (${CARD}, ${`${T}b`}, 'pending', ${`${T}toknew`}, now()),
    (${CARD}, ${`${T}c`}, 'credited', ${`${T}tokpaid`}, now() - make_interval(days => ${RETENTION.pendingVisitDays + 1}))`

  const r = await call(`Bearer ${process.env.CRON_SECRET}`)
  assert.equal(r.status, 200)
  const body = await r.json()
  assert.ok(body.expiredGifts >= 1 && body.deletedRequestLogs >= 1 && body.deletedPendingVisits >= 1 && Array.isArray(body.pools))

  const gifts = await sql`SELECT stripe_session, status FROM donations WHERE stripe_session LIKE ${'%' + T + '%'} ORDER BY created_at`
  assert.deepEqual(gifts.map((g) => g.status), ['expired', 'pending'], 'old abandoned checkout expired, a new one kept')
  const logs = await sql`SELECT session_hash FROM request_log WHERE session_hash LIKE ${T + '%'}`
  assert.deepEqual(logs.map((l) => l.session_hash), [`${T}new`], 'old request log deleted, recent kept')
  const vis = await sql`SELECT token FROM visits WHERE card_id = ${CARD} ORDER BY token`
  assert.deepEqual(vis.map((v) => v.token), [`${T}toknew`, `${T}tokpaid`], 'old undecided visit deleted; recent and credited (ledger) kept')
  console.log(`PASS maintenance: cron secret required; abandoned checkouts expired after ${RETENTION.pendingGiftHours} h; ` +
    `request log kept ${RETENTION.requestLogDays} days; undecided visits ${RETENTION.pendingVisitDays} days; ledger rows kept`)
} finally {
  await sql`DELETE FROM donations WHERE stripe_session LIKE ${'%' + T + '%'}`
  await sql`DELETE FROM request_log WHERE session_hash LIKE ${T + '%'}`
  await sql`DELETE FROM visits WHERE card_id = ${CARD}`
  await sql`DELETE FROM share_cards WHERE id = ${CARD}`
}
