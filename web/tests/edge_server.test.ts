// Server edge cases, through the real handlers against the test database. None of these requests reach Stripe:
// every one is refused (or settled) before a payment session would be created.
//   1  checkout: bad JSON, unknown / unlisted / adopted pet, out-of-range amounts and tips, Studio amount bounds
//   2  share links and ledger lookups for pets that are gone; shelter actions without the key
//   3  settlement when the sponsor pool is used up, or when no pool is active: the gift is paid, unmatched
// Run: npx tsx --env-file=.env.test.local tests/edge_server.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { sql } from '../api/_lib/server.js'

const { POST: checkout } = await import('../api/checkout.js')
const { POST: share } = await import('../api/share.js')
const { GET: ledger } = await import('../api/ledger.js')
const { POST: adopted } = await import('../api/adopted.js')
const { settlePaid } = await import('../api/_lib/settle.js')

const T = Date.now().toString(36).slice(-6)
const ADOPTED = `ea${T}`, UNLISTED = `eu${T}`, OPEN = `eo${T}`
const req = (path: string, body?: unknown, headers: Record<string, string> = {}) => new Request(`http://localhost${path}`, {
  method: body === undefined ? 'GET' : 'POST', ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
  headers: { 'x-forwarded-for': '10.240.3.7', 'user-agent': `edge ${T}`, 'content-type': 'application/json', ...headers } })
const status = async (r: Promise<Response>) => (await r).status
const pools = await sql`SELECT id, spent_sen, active FROM match_pools ORDER BY id`

try {
  await sql`INSERT INTO pets (id, name, long_stay, goal_sen, listed, adopted_at) VALUES
    (${ADOPTED}, 'Edge Adopted', 0.5, 10000, true, now()), (${UNLISTED}, 'Edge Unlisted', 0.5, 10000, false, NULL),
    (${OPEN}, 'Edge Open', 0.5, 10000, true, NULL)`

  // 1 -----------------------------------------------------------------------------------------------------------
  const gift = (petId: string, amountRm: unknown, tipPct: unknown = 0) => checkout(req('/api/checkout', { petId, amountRm, tipPct, mode: 'once' }))
  assert.equal(await status(checkout(req('/api/checkout', '{not json'))), 400)
  assert.equal(await status(gift('nosuchpet1', 10)), 404)
  assert.equal(await status(gift(UNLISTED, 10)), 404, 'unlisted pets cannot receive gifts')
  const r409 = await gift(ADOPTED, 10)
  assert.equal(r409.status, 409); assert.match((await r409.json()).error, /has been adopted/)
  for (const a of [0, 4, 1001, 2.5, '10; drop', null]) assert.equal(await status(gift(OPEN, a)), 400, `amount ${a}`)
  for (const t of [7, -5, 100, 'x']) assert.equal(await status(gift(OPEN, 10, t)), 400, `tip ${t}`)
  for (const a of [1, 101, 3.5]) assert.equal(await status(checkout(req('/api/checkout', { kind: 'studio', amountRm: a }))), 400, `studio ${a}`)

  // 2 -----------------------------------------------------------------------------------------------------------
  assert.equal(await status(share(req('/api/share', { petId: ADOPTED }))), 409, 'no share links for adopted pets')
  assert.equal(await status(share(req('/api/share', { petId: UNLISTED }))), 404)
  assert.equal(await status(ledger(req('/api/ledger?pet=nosuchpet1'))), 404)
  assert.equal(await status(adopted(req('/api/adopted', { petId: OPEN }))), 401, 'marking adopted needs the shelter key')
  assert.equal(await status(adopted(req('/api/adopted', { petId: 'nosuchpet1' }, { 'x-shelter-key': process.env.SHELTER_DEMO_KEY! }))), 404)

  // 3 -----------------------------------------------------------------------------------------------------------
  const pending = async (amount: number) => {
    const s = `cs_test_edge_${T}_${Math.random().toString(36).slice(2, 8)}`
    await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session) VALUES (${OPEN}, 'once', ${amount}, ${s})`
    return s
  }
  const after = async (s: string) => (await sql`SELECT status, match_sen, match_pool_id FROM donations WHERE stripe_session = ${s}`)[0]
  await sql`UPDATE match_pools SET spent_sen = budget_sen WHERE active`
  const s1 = await pending(2000); await settlePaid(s1)
  assert.deepEqual({ ...(await after(s1)) }, { status: 'paid', match_sen: 0, match_pool_id: null }, 'used-up pool: paid, not matched')
  await sql`UPDATE match_pools SET active = false`
  const s2 = await pending(2000); await settlePaid(s2)
  assert.deepEqual({ ...(await after(s2)) }, { status: 'paid', match_sen: 0, match_pool_id: null }, 'no active pool: paid, not matched')
  await settlePaid(s2)
  assert.equal((await sql`SELECT count(*)::int AS n FROM donations WHERE stripe_session = ${s2}`)[0].n, 1, 'settling twice changes nothing')

  console.log('PASS server edge cases: checkout refuses bad JSON, unknown/unlisted (404) and adopted (409) pets, out-of-range ' +
    'amounts and tips before Stripe; share/ledger/shelter actions refuse missing pets and keys; gifts settle unmatched ' +
    'when the sponsor pool is used up or inactive')
} finally {
  for (const p of pools) await sql`UPDATE match_pools SET spent_sen = ${p.spent_sen}, active = ${p.active} WHERE id = ${p.id}`
  await sql`DELETE FROM sponsorship_events WHERE subscription_id IN (SELECT subscription_id FROM sponsorships WHERE pet_id IN (${ADOPTED}, ${UNLISTED}, ${OPEN}))`
  await sql`DELETE FROM donations WHERE pet_id IN (${ADOPTED}, ${UNLISTED}, ${OPEN})`
  await sql`DELETE FROM share_cards WHERE pet_id IN (${ADOPTED}, ${UNLISTED}, ${OPEN})`
  await sql`DELETE FROM pets WHERE id IN (${ADOPTED}, ${UNLISTED}, ${OPEN})`
}
