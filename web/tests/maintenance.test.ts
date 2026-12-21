// Daily maintenance job (api/cron.ts): only Vercel Cron's bearer secret may run it; it expires abandoned
// checkouts, enforces request-log and pending-visit retention, keeps everything recent, and extends the care goal
// of pets still waiting after 100 days by 30 days of food at a time.
// Run: npx tsx --env-file=.env.test.local tests/maintenance.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { sql } from '../api/_lib/server.js'

process.env.CRON_SECRET = 'test-cron-secret-' + Math.random().toString(36).slice(2)
const { GET: cron, RETENTION, GOAL_EXTENSION } = await import('../api/cron.js')
const T = `mt${Date.now().toString(36)}`
const call = (auth?: string) => cron(new Request('http://localhost/api/cron', { headers: auth ? { authorization: auth } : {} }))
const CARD = `${T}`.slice(0, 10).padEnd(10, 'x')
const costs = JSON.parse(readFileSync(new URL('../public/models/care_costs.json', import.meta.url), 'utf8'))
assert.deepEqual(GOAL_EXTENSION, { afterDays: costs.goal_extension.after_days, days: costs.goal_extension.days },
  'cron goal extension matches care_costs.json')
// goal-extension pets: P(ending) a = listed 101 days ago, b = 99 days, c = adopted, d = 101 days but unlisted,
// e = 131 days ago with one extension already (due for a second), f = 129 days with one extension (not yet due)
const GP = (k: string) => `${T}${k}`.slice(0, 20)
const listedAgo = { a: 101, b: 99, c: 150, d: 101, e: 131, f: 129 } as Record<string, number>
try {
  for (const [k, days] of Object.entries(listedAgo)) {
    const ext = k === 'e' || k === 'f' ? 1 : 0
    await sql`INSERT INTO pets (id, name, long_stay, goal_sen, extend_sen, extensions, listed, listed_at, adopted_at)
      VALUES (${GP(k)}, 'Test', 0.5, ${50000 + ext * 9000}, 9000, ${ext}, ${k !== 'd'}, now() - make_interval(days => ${days}),
        ${k === 'c' ? new Date().toISOString() : null})`
  }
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
  assert.ok(body.extendedGoals >= 2)
  const goal = async () => Object.fromEntries((await sql`SELECT id, goal_sen, extensions FROM pets WHERE id LIKE ${T + '%'}`)
    .map((p) => [Object.keys(listedAgo).find((k) => GP(k) === p.id), [p.goal_sen, p.extensions]]))
  assert.deepEqual(await goal(), { a: [59000, 1], b: [50000, 0], c: [50000, 0], d: [50000, 0], e: [68000, 2], f: [59000, 1] },
    'only listed, unadopted pets past day 100 (then every 30 days) gain 30 days of food')
  await call(`Bearer ${process.env.CRON_SECRET}`)
  assert.deepEqual((await goal()).a, [59000, 1], 'a second run the same day adds nothing')
  // the ledger serves the grown goal: per pet, and in the feed's list of extended goals
  const { GET: ledger } = await import('../api/ledger.js')
  const one = await (await ledger(new Request(`http://localhost/api/ledger?pet=${GP('a')}`))).json()
  assert.equal(one.goalRm, 590); assert.equal(one.goalExtensions, 1)
  const all = await (await ledger(new Request('http://localhost/api/ledger'))).json()
  assert.deepEqual(all.extendedGoals.filter((g: { petId: string }) => g.petId.startsWith(T)).map((g: { goalRm: number }) => g.goalRm),
    [590, 680, 590], 'extended goals listed (a, e, f)')

  const gifts = await sql`SELECT stripe_session, status FROM donations WHERE stripe_session LIKE ${'%' + T + '%'} ORDER BY created_at`
  assert.deepEqual(gifts.map((g) => g.status), ['expired', 'pending'], 'old abandoned checkout expired, a new one kept')
  const logs = await sql`SELECT session_hash FROM request_log WHERE session_hash LIKE ${T + '%'}`
  assert.deepEqual(logs.map((l) => l.session_hash), [`${T}new`], 'old request log deleted, recent kept')
  const vis = await sql`SELECT token FROM visits WHERE card_id = ${CARD} ORDER BY token`
  assert.deepEqual(vis.map((v) => v.token), [`${T}toknew`, `${T}tokpaid`], 'old undecided visit deleted; recent and credited (ledger) kept')
  console.log(`PASS maintenance: cron secret required; abandoned checkouts expired after ${RETENTION.pendingGiftHours} h; ` +
    `request log kept ${RETENTION.requestLogDays} days; undecided visits ${RETENTION.pendingVisitDays} days; ledger rows kept; ` +
    `goals extended by ${GOAL_EXTENSION.days} days of food after day ${GOAL_EXTENSION.afterDays}, once per step`)
} finally {
  await sql`DELETE FROM donations WHERE stripe_session LIKE ${'%' + T + '%'}`
  await sql`DELETE FROM request_log WHERE session_hash LIKE ${T + '%'}`
  await sql`DELETE FROM visits WHERE card_id = ${CARD}`
  await sql`DELETE FROM share_cards WHERE id = ${CARD}`
  await sql`DELETE FROM pets WHERE id LIKE ${T + '%'}`
}
