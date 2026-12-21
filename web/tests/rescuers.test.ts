// Rescuer onboarding and payouts, through the real handlers against the test database.
//   A  applications: validation (no contact details), BotID, per-network limit
//   B  staff verification: shelter key, all four checklist items required, public list shows verified only
//   C  payout states: held, releasable, awaiting verification, paid; pending gifts never count
//   D  payout runs: exact amounts, two runs at once pay each item once, a re-run pays nothing new
//   E  hold expiry, suspension (stops payouts) and late verification (releases what waited)
//   F  HTTP: public statement, item-level CSV (key), run endpoint (key)
//   G  sponsor platform fee: invoiced on top of pool spend, pets keep the full match
// Run: npx tsx --env-file=.env.test.local tests/rescuers.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { sql } from '../api/_lib/server.js'

const { GET: rescGet, POST: rescPost, RESCUER_LIMITS } = await import('../api/rescuers.js')
const payGet = rescGet, payPost = rescPost  // payouts live in the rescuers function (api/_lib/payoutsApi.ts)
const { runPayouts, statement, sponsorFeeSen } = await import('../api/_lib/payouts.js')
const { GET: ledger } = await import('../api/ledger.js')

const KEY = process.env.SHELTER_DEMO_KEY!
const T = Date.now().toString(36).slice(-6)
let ipN = 0
const ip = (net = `10.231.${++ipN & 255}`) => `${net}.9`
const req = (path: string, o: { method?: string; body?: unknown; ip?: string; key?: boolean } = {}) =>
  new Request(`http://localhost${path}`, {
    method: o.method ?? 'GET', ...(o.body !== undefined ? { body: JSON.stringify(o.body) } : {}),
    headers: { 'x-forwarded-for': o.ip ?? ip(), 'user-agent': `rescuer-test ${T}`, 'content-type': 'application/json',
      ...(o.key ? { 'x-shelter-key': KEY } : {}) },
  })
const apply = (body: unknown, from?: string) => rescPost(req('/api/rescuers', { method: 'POST', body: { action: 'apply', ...(body as object) }, ip: from }))
const staff = (body: unknown, key = true) => rescPost(req('/api/rescuers', { method: 'POST', body, key }))
const ALL = { account: true, identity: true, bank: true, reporting: true }
const made = { rescuers: [] as string[], pets: [] as string[], cards: [] as string[] }

try {
  // A ----------------------------------------------------------------------------------------------------------
  for (const [body, why] of [
    [{ name: 'Paws mail me at a@b.co', kind: 'shelter', state: 'Selangor' }, 'email'],
    [{ name: 'Call 012 345 6789', kind: 'shelter', state: 'Selangor' }, 'phone number'],
    [{ name: 'see https://x.y', kind: 'shelter', state: 'Selangor' }, 'link'],
    [{ name: 'ab', kind: 'shelter', state: 'Selangor' }, 'too short'],
    [{ name: 'Kind Paws', kind: 'company', state: 'Selangor' }, 'kind'],
    [{ name: 'Kind Paws', kind: 'shelter', state: 'Atlantis' }, 'state'],
  ] as const) assert.equal((await apply(body)).status, 400, `rejects ${why}`)

  const net = '10.232.7'
  const ids: string[] = []
  for (let i = 0; i < RESCUER_LIMITS.applicationsPerNetworkPerDay; i++) {
    const r = await apply({ name: `Test Rescue ${T} ${i}`, kind: i ? 'individual' : 'shelter', state: 'Pulau Pinang' }, `${net}.${i + 1}`)
    assert.equal(r.status, 200, await r.clone().text())
    const j = await r.json(); assert.match(j.id, /^a[0-9a-f]{10}$/); assert.equal(j.status, 'applied'); ids.push(j.id)
  }
  made.rescuers.push(...ids)
  assert.equal((await apply({ name: `Test Rescue ${T} x`, kind: 'shelter', state: 'Johor' }, `${net}.200`)).status, 429, 'per-network daily limit')
  const other = await apply({ name: `Test Rescue ${T} other`, kind: 'individual', state: 'Sabah' }, ip())
  assert.equal(other.status, 200, 'another network can still apply')
  const idC = (await other.json()).id as string; made.rescuers.push(idC)
  const [stored] = await sql`SELECT network_hash FROM rescuers WHERE id = ${ids[0]}`
  assert.match(stored.network_hash, /^[0-9a-f]{24}$/, 'stores a network hash, never an IP')

  process.env.FULLBOWL_BOTID_DEV = 'BAD-BOT'
  assert.equal((await apply({ name: `Bot Rescue ${T}`, kind: 'shelter', state: 'Johor' })).status, 403, 'BotID blocks applications')
  delete process.env.FULLBOWL_BOTID_DEV

  // B ----------------------------------------------------------------------------------------------------------
  const [idA, idB] = ids
  assert.equal((await staff({ action: 'verify', id: idA, checks: ALL }, false)).status, 401, 'verify needs the shelter key')
  assert.equal((await staff({ action: 'verify', id: 'a0000000000', checks: ALL })).status, 404)
  assert.equal((await staff({ action: 'verify', id: 'not an id', checks: ALL })).status, 404)
  const partial = await (await staff({ action: 'verify', id: idA, checks: { ...ALL, bank: false } })).json()
  assert.equal(partial.status, 'applied', 'three of four checks is not enough'); assert.deepEqual(partial.missing, ['bank'])
  const ok = await (await staff({ action: 'verify', id: idA, checks: ALL })).json()
  assert.equal(ok.status, 'verified'); assert.deepEqual(ok.missing, [])
  const pub = (await (await rescGet(req('/api/rescuers'))).json()).rescuers as { id: string; checks?: unknown }[]
  assert.ok(pub.some((r) => r.id === idA) && !pub.some((r) => r.id === idB), 'public list: verified rescuers only')
  assert.ok(pub.every((r) => r.checks === undefined), 'public list hides checklists')
  assert.equal((await rescGet(req('/api/rescuers?all=1'))).status, 401)
  const priv = (await (await rescGet(req('/api/rescuers?all=1', { key: true }))).json()).rescuers as { id: string; checks: unknown }[]
  assert.deepEqual(priv.find((r) => r.id === idB)?.checks, {}, 'staff see applicants and their checklists')

  // C ----------------------------------------------------------------------------------------------------------
  const PA = `ta${T}`, PB = `tb${T}`, PN = `tn${T}`
  for (const [id, r] of [[PA, idA], [PB, idB], [PN, null]] as const) {
    await sql`INSERT INTO pets (id, name, long_stay, goal_sen, listed, rescuer_id) VALUES (${id}, ${'Test ' + id}, 0.5, 10000, false, ${r})`
    made.pets.push(id)
  }
  const gift = async (pet: string, amount: number, match: number, settle: string, status = 'paid') =>
    (await sql`INSERT INTO donations (pet_id, mode, amount_sen, match_sen, stripe_session, status, paid_at, settle_after)
      VALUES (${pet}, 'once', ${amount}, ${match}, ${`cs_test_resc_${T}_${Math.random().toString(36).slice(2)}`}, ${status},
        now() - interval '8 days', now() + ${settle}::interval) RETURNING id`)[0].id as number
  const dA1 = await gift(PA, 1000, 1000, '-1 hour')
  const dA2 = await gift(PA, 500, 0, '3 days')
  await gift(PA, 9900, 0, '-1 day', 'pending')
  const dB1 = await gift(PB, 700, 0, '-1 hour')
  await gift(PN, 300, 0, '-1 hour')
  const card = `Rt${T}`.padEnd(10, 'k').slice(0, 10); made.cards.push(card)
  await sql`INSERT INTO share_cards (id, pet_id, sharer_hash) VALUES (${card}, ${PA}, 'test')`
  await sql`INSERT INTO visits (card_id, visitor_hash, verdict, credited_sen, decided_at, settle_after, token)
    VALUES (${card}, ${'v' + T}, 'credited', 20, now() - interval '8 days', now() - interval '1 day', ${'tok' + T})`
  await sql`INSERT INTO visits (card_id, visitor_hash, verdict, credited_sen, decided_at, settle_after, token)
    VALUES (${card}, ${'w' + T}, 'bot', 0, now(), NULL, ${'tok2' + T})`

  const row = async (id: string | null) => (await statement(true)).find((r) => r.rescuerId === id)!
  let a = await row(idA)
  assert.deepEqual([a.heldSen, a.releasableSen, a.awaitingSen, a.paidSen], [500, 2020, 0, 0], 'A before the run')
  assert.deepEqual([(await row(idB)).awaitingSen, (await row(idB)).releasableSen], [700, 0], 'unverified rescuer: awaiting verification')
  assert.ok((await row(null)).awaitingSen >= 300, 'items of pets without a rescuer are never releasable')

  // D ----------------------------------------------------------------------------------------------------------
  const runs = await Promise.all([runPayouts(), runPayouts(), runPayouts()])
  const forA = runs.flat().filter((p) => p.rescuerId === idA)
  assert.equal(forA.length, 1, 'three runs at once: exactly one payout')
  assert.deepEqual([forA[0].amountSen, forA[0].giftsSen, forA[0].matchesSen, forA[0].bountiesSen, forA[0].items], [2020, 1000, 1000, 20, 2])
  assert.ok(!runs.flat().some((p) => p.rescuerId === idB), 'no payout to an unverified rescuer')
  assert.ok(!(await runPayouts()).some((p) => p.rescuerId === idA), 'a re-run pays nothing new')
  const [m] = await sql`SELECT (SELECT payout_id FROM donations WHERE id = ${dA1}) AS d1, (SELECT payout_id FROM donations WHERE id = ${dA2}) AS d2,
    (SELECT payout_id FROM visits WHERE token = ${'tok' + T}) AS v1, (SELECT payout_id FROM donations WHERE id = ${dB1}) AS b1`
  assert.equal(Number(m.d1), forA[0].id); assert.equal(Number(m.v1), forA[0].id); assert.equal(m.d2, null); assert.equal(m.b1, null)
  a = await row(idA)
  assert.deepEqual([a.heldSen, a.releasableSen, a.paidSen, a.payouts], [500, 0, 2020, 1], 'A after the run')
  await assert.rejects(async () => sql`INSERT INTO payouts (rescuer_id, amount_sen, gifts_sen, matches_sen, bounties_sen, items) VALUES (${idA}, 100, 50, 0, 0, 1)`,
    'a payout must add up')

  // E ----------------------------------------------------------------------------------------------------------
  await sql`UPDATE donations SET settle_after = now() - interval '1 minute' WHERE id = ${dA2}`
  const second = (await runPayouts()).filter((p) => p.rescuerId === idA)
  assert.deepEqual(second.map((p) => p.amountSen), [500], 'released after the hold')
  assert.equal((await (await staff({ action: 'suspend', id: idA })).json()).status, 'suspended')
  await gift(PA, 400, 0, '-1 hour')
  assert.ok(!(await runPayouts()).some((p) => p.rescuerId === idA), 'no payouts while suspended')
  assert.equal((await row(idA)).awaitingSen, 400)
  await staff({ action: 'verify', id: idB, checks: ALL })
  assert.deepEqual((await runPayouts()).filter((p) => p.rescuerId === idB).map((p) => p.amountSen), [700], 'verification releases what waited')

  // F ----------------------------------------------------------------------------------------------------------
  const pubPay = await (await payGet(req('/api/rescuers?view=payouts'))).json()
  const pa = pubPay.rescuers.find((r: { rescuerId: string }) => r.rescuerId === idA)
  assert.ok(!pa, 'suspended rescuers are not named in public')
  const folded = pubPay.rescuers.find((r: { status: string }) => r.status === 'unverified')
  assert.ok(folded && folded.awaitingRm >= 4, 'their money still shows, in one unnamed row')
  const sumPub = (k: string) => Math.round(pubPay.rescuers.reduce((s: number, r: Record<string, number>) => s + r[k], 0) * 100)
  const all = await statement(true)
  assert.equal(sumPub('awaitingRm'), all.reduce((s, r) => s + r.awaitingSen, 0), 'public rows add up to every item')
  assert.equal(sumPub('paidRm'), all.reduce((s, r) => s + r.paidSen, 0))
  assert.ok(!pubPay.rescuers.some((r: { rescuerId: string }) => r.rescuerId === idC), 'applicants are not public')
  const pb = pubPay.rescuers.find((r: { rescuerId: string }) => r.rescuerId === idB)
  assert.equal(pb.paidRm, 7); assert.ok(pubPay.recentPayouts.some((p: { rescuerId: string }) => p.rescuerId === idB))
  assert.equal((await payGet(req('/api/rescuers?view=payouts&all=1'))).status, 401)
  const staffPay = await (await payGet(req('/api/rescuers?view=payouts&all=1', { key: true }))).json()
  assert.ok(staffPay.rescuers.some((r: { rescuerId: string }) => r.rescuerId === idC), 'staff see applicants')
  assert.equal((await payGet(req(`/api/rescuers?view=payouts&rescuer=${idA}&format=csv`))).status, 401, 'CSV needs the key')
  assert.equal((await payGet(req('/api/rescuers?view=payouts&rescuer=a0000000000&format=csv', { key: true }))).status, 404)
  const csv = await payGet(req(`/api/rescuers?view=payouts&rescuer=${idA}&format=csv`, { key: true }))
  assert.match(csv.headers.get('content-type')!, /text\/csv/)
  const lines = (await csv.text()).trim().split('\n')
  assert.equal(lines[0], 'item,date,pet_id,pet,kind,gift_rm,match_rm,bounty_rm,release_after,state,payout_id')
  assert.equal(lines.length - 1, 4, 'four items: three paid gifts and one bounty (pending gifts and bot visits excluded)')
  assert.deepEqual(lines.slice(1).map((l) => l.split(',')[9]).sort(), ['awaiting_verification', 'paid', 'paid', 'paid'])
  assert.equal((await payPost(req('/api/rescuers', { method: 'POST', body: { action: 'run' } }))).status, 401)
  const run = await payPost(req('/api/rescuers', { method: 'POST', body: { action: 'run' }, key: true }))
  assert.equal(run.status, 200); assert.equal((await run.json()).simulated, true)

  // G ----------------------------------------------------------------------------------------------------------
  assert.equal(sponsorFeeSen(2000, 20, 1000), 202); assert.equal(sponsorFeeSen(0, 0, 1000), 0); assert.equal(sponsorFeeSen(5, 0, 1000), 1)
  const [pool] = await sql`SELECT spent_sen, bounty_spent_sen, platform_fee_bp FROM match_pools WHERE active ORDER BY id LIMIT 1`
  const L = await (await ledger(req('/api/ledger'))).json()
  const fee = sponsorFeeSen(pool.spent_sen, pool.bounty_spent_sen, pool.platform_fee_bp)
  assert.equal(L.pools[0].platformFeeRm, fee / 100)
  assert.equal(L.pools[0].sponsorInvoicedRm, (pool.spent_sen + pool.bounty_spent_sen + fee) / 100)
  assert.equal(L.pools[0].platformFeePct, pool.platform_fee_bp / 100)

  console.log(`PASS rescuers: applications validated (no contact details), BotID and ${RESCUER_LIMITS.applicationsPerNetworkPerDay}/network/day; ` +
    'verification needs all 4 checks; payouts pay releasable items of verified rescuers once (3 concurrent runs), ' +
    'hold, suspension and late verification respected; public statement, keyed CSV; sponsor fee on top of spend')
} finally {
  delete process.env.FULLBOWL_BOTID_DEV
  if (made.pets.length) {
    await sql`DELETE FROM visits WHERE card_id = ANY(${made.cards})`
    await sql`DELETE FROM share_cards WHERE id = ANY(${made.cards})`
    await sql`DELETE FROM donations WHERE pet_id = ANY(${made.pets})`
  }
  await sql`DELETE FROM payouts WHERE rescuer_id = ANY(${made.rescuers})`
  await sql`DELETE FROM pets WHERE id = ANY(${made.pets})`
  await sql`DELETE FROM rescuers WHERE id = ANY(${made.rescuers}) OR name LIKE ${'%' + T + '%'}`
}
