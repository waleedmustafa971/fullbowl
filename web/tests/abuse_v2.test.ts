// Red team v2: the attacks the independent audit found, run through the real handlers against the test database.
//   A  one network, rotating user-agents, one link     -> at most CAPS.networkCard bounties
//   B  the same network across many links              -> at most CAPS.network bounties a day in total
//   C  a pet's daily bounty ceiling                    -> CAPS.pet
//   D  Vercel BotID says "bot"                          -> no bounty, no share link, no checkout
//   E  share-link spam from one network, rotating UAs  -> SHARE_LIMITS.networkPerHour
//   F  separate budgets                                -> bounties cannot starve donor matching, and vice versa
//   G  free test-mode gifts draining the match pool    -> per-network and daily match ceilings
//   H  a shared thank-you URL (session id)              -> cannot open the donor's sponsorship portal
//   I  checkout flooding with rotating UAs              -> per-network checkout limit
//   J  concurrency: bursts of beacons and settlements  -> caps hold exactly
// Run: npx tsx --env-file=.env.test.local tests/abuse_v2.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { copyFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { networkHash, ownerHash, sql, visitorHash } from '../api/_lib/server.js'

const { POST: share } = await import('../api/share.js')
const { GET: landing } = await import('../api/v.js')
const { POST: beacon, CAPS } = await import('../api/visit.js')
const { POST: checkout, CHECKOUT_LIMITS } = await import('../api/checkout.js')
const { POST: portal } = await import('../api/portal.js')
const { settlePaid, MATCH_LIMITS } = await import('../api/_lib/settle.js')
const { SHARE_LIMITS } = await import('../api/share.js')

const T = `r${Date.now().toString(36)}`
const PET = `${T}a`.slice(0, 12), PET2 = `${T}b`.slice(0, 12)
const PHOTOS = join(process.cwd(), 'public', 'demo', 'pets')
type V = { ip: string; ua: string; cookie?: string }
let n = 0
/** A visitor on its own /24 network, or on the given one (`net` = first three octets). */
const visitor = (net?: string): V => {
  n++
  return { ip: net ? `${net}.${n & 255}` : `10.${120 + (n >> 8)}.${n & 255}.7`, ua: `Mozilla/5.0 (rt ${T} ${n}) Chrome/131.0.${n}` }
}
const req = (v: V, path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, {
  ...init, headers: { 'x-forwarded-for': v.ip, 'user-agent': v.ua, 'content-type': 'application/json', referer: 'http://localhost/',
    ...(v.cookie ? { cookie: v.cookie } : {}), ...(init.headers ?? {}) } })
const hashes = new Set<string>()
const track = (v: V) => { hashes.add(visitorHash(req(v, '/'))); hashes.add(`net:${networkHash(req(v, '/'))}`); return v }

async function newLink(sharer: V, petId = PET): Promise<string> {
  const r = await share(req(track(sharer), '/api/share', { method: 'POST', body: JSON.stringify({ petId }) }))
  assert.equal(r.status, 200, await r.clone().text())
  return (await r.json()).id
}
/** A full human-like visit: page, stylesheet, script, photo, 6 s of dwell, then the beacon. Returns the verdict row. */
async function visit(v: V, card: string) {
  track(v)
  const html = await (await landing(req(v, `/api/v?id=${card}`))).text()
  for (const a of ['css', 'js', 'img']) await landing(req(v, `/api/v?id=${card}&a=${a}`))
  const t = html.match(/data-t="([0-9a-f]{32})"/)![1]
  await sql`UPDATE visits SET created_at = created_at - interval '6 seconds' WHERE token = ${t}`
  await sql`UPDATE request_log SET ts = ts - interval '6 seconds' WHERE session_hash = ${visitorHash(req(v, '/'))}`
  return t
}
const beaconFor = async (v: V, t: string) => {
  await beacon(req(v, '/api/visit', { method: 'POST', body: JSON.stringify({ t }) }))
  return (await sql`SELECT verdict, reason FROM visits WHERE token = ${t}`)[0] as { verdict: string; reason: string }
}
const tally = (rows: { verdict: string; reason: string }[]) =>
  rows.reduce<Record<string, number>>((m, r) => ({ ...m, [`${r.verdict}:${r.reason}`]: (m[`${r.verdict}:${r.reason}`] ?? 0) + 1 }), {})

const [pool0] = await sql`SELECT id, spent_sen, bounty_spent_sen, bounty_budget_sen, budget_sen, daily_match_cap_sen, bounty_sen
  FROM match_pools WHERE active ORDER BY id LIMIT 1`
const photo = readdirSync(PHOTOS).find((f) => f.endsWith('.jpg'))!
const sessions: string[] = []
try {
  await sql`INSERT INTO pets (id, name, long_stay, goal_sen) VALUES (${PET}, 'Red A', 0.5, 50000), (${PET2}, 'Red B', 0.5, 50000)`
  for (const p of [PET, PET2]) copyFileSync(join(PHOTOS, photo), join(PHOTOS, `${p}.jpg`))
  // Start the test from a clean day for these limits: no bounties or matches recorded "today" by earlier runs.
  await sql`UPDATE visits SET decided_at = decided_at - interval '2 days' WHERE verdict = 'credited' AND decided_at > now() - interval '1 day'`
  await sql`UPDATE donations SET paid_at = paid_at - interval '2 days' WHERE match_sen > 0 AND paid_at > now() - interval '1 day'`

  // A. One network (10.66.1.x), a new user-agent for every visit, all behaving like people, on one link.
  const card = await newLink(visitor())
  const farmA: { verdict: string; reason: string }[] = []
  for (let i = 0; i < CAPS.networkCard + 3; i++) { const v = visitor('10.66.1'); farmA.push(await beaconFor(v, await visit(v, card))) }
  assert.deepEqual(tally(farmA), { 'credited:ok': CAPS.networkCard, 'cap:network_link_daily_cap': 3 }, JSON.stringify(tally(farmA)))

  // B. The same network across fresh links (each made by a different sharer): stops at CAPS.network in total.
  const farmB: { verdict: string; reason: string }[] = []
  for (let i = 0; i < CAPS.network + 2 - CAPS.networkCard; i++) {
    const c = await newLink(visitor(), i % 2 ? PET : PET2)
    const v = visitor('10.66.1')
    farmB.push(await beaconFor(v, await visit(v, c)))
  }
  assert.deepEqual(tally(farmB), { 'credited:ok': CAPS.network - CAPS.networkCard, 'cap:network_daily_cap': 2 }, JSON.stringify(tally(farmB)))

  // C. A pet's daily ceiling: with CAPS.pet credited visits today, the next real visitor is not paid.
  const cardC = await newLink(visitor(), PET2)
  const filler = await newLink(visitor(), PET2)
  const [{ c: already }] = await sql`SELECT count(*)::int AS c FROM visits x JOIN share_cards s ON s.id = x.card_id
    WHERE s.pet_id = ${PET2} AND x.verdict = 'credited' AND x.decided_at > now() - interval '1 day'`
  for (let i = already; i < CAPS.pet; i++) {
    await sql`INSERT INTO visits (card_id, visitor_hash, verdict, credited_sen, decided_at, token)
      VALUES (${filler}, ${`${T}pf${i}`}, 'credited', 0, now(), ${`${T}pt${i}`})`
  }
  const vc = visitor()
  assert.deepEqual(await beaconFor(vc, await visit(vc, cardC)), { verdict: 'cap', reason: 'pet_daily_cap' })

  // D. BotID reports a bot: no bounty, no share link, no checkout (and Stripe is never called).
  process.env.FULLBOWL_BOTID_DEV = 'BAD-BOT'
  try {
    const vd = visitor()
    const td = await (async () => { process.env.FULLBOWL_BOTID_DEV = ''; const t = await visit(vd, card); process.env.FULLBOWL_BOTID_DEV = 'BAD-BOT'; return t })()
    assert.deepEqual(await beaconFor(vd, td), { verdict: 'bot', reason: 'botid' })
    const sd = await share(req(track(visitor()), '/api/share', { method: 'POST', body: JSON.stringify({ petId: PET }) }))
    assert.equal(sd.status, 403)
    const cd = await checkout(req(track(visitor()), '/api/checkout', { method: 'POST', body: JSON.stringify({ petId: PET, amountRm: 20, mode: 'once', tipPct: 0 }) }))
    assert.equal(cd.status, 403)
    const cs = await checkout(req(track(visitor()), '/api/checkout', { method: 'POST', body: JSON.stringify({ kind: 'studio', amountRm: 5 }) }))
    assert.equal(cs.status, 403)
  } finally { delete process.env.FULLBOWL_BOTID_DEV }

  // E. Share-link spam from one network with a new user-agent each time.
  let made = 0, refused = 0
  for (let i = 0; i < SHARE_LIMITS.networkPerHour + 2; i++) {
    const r = await share(req(track(visitor('10.66.2')), '/api/share', { method: 'POST', body: JSON.stringify({ petId: i % 2 ? PET : PET2 }) }))
    if (r.status === 200) made++; else if (r.status === 429) refused++
  }
  assert.deepEqual([made, refused], [SHARE_LIMITS.networkPerHour, 2])

  // F. Separate budgets. Bounty budget used up: visits stop paying, donor matching is unaffected.
  await sql`UPDATE match_pools SET bounty_spent_sen = bounty_budget_sen WHERE id = ${pool0.id}`
  const vf = visitor()
  assert.deepEqual(await beaconFor(vf, await visit(vf, await newLink(visitor()))), { verdict: 'cap', reason: 'pool_empty' })
  const fGift = `cs_test_${T}fgift00000`; sessions.push(fGift)
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session) VALUES (${PET}, 'once', 2000, ${fGift})`
  await settlePaid(fGift)
  assert.equal((await sql`SELECT match_sen FROM donations WHERE stripe_session = ${fGift}`)[0].match_sen, 2000, 'gift still matched')
  // ... and match budget used up: bounties still pay.
  const [{ spent_sen: spentF }] = await sql`SELECT spent_sen FROM match_pools WHERE id = ${pool0.id}`
  await sql`UPDATE match_pools SET bounty_spent_sen = ${pool0.bounty_spent_sen}, spent_sen = budget_sen WHERE id = ${pool0.id}`
  const vf2 = visitor()
  assert.equal((await beaconFor(vf2, await visit(vf2, await newLink(visitor())))).verdict, 'credited')
  await sql`UPDATE match_pools SET spent_sen = ${spentF} WHERE id = ${pool0.id}`

  // G. Many free test-mode gifts from one network: only MATCH_LIMITS.perNetworkPerDay are matched (all are paid).
  const gNet = networkHash(req(visitor('10.66.3'), '/'))
  const gifts: string[] = []
  for (let i = 0; i < MATCH_LIMITS.perNetworkPerDay + 2; i++) {
    const s = `cs_test_${T}g${String(i).padStart(9, '0')}`; gifts.push(s); sessions.push(s)
    await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session, network_hash) VALUES (${PET}, 'once', 1000, ${s}, ${gNet})`
  }
  for (const s of gifts) await settlePaid(s)
  const g = await sql`SELECT status, match_sen FROM donations WHERE stripe_session = ANY(${gifts}) ORDER BY stripe_session`
  assert.ok(g.every((r) => r.status === 'paid'))
  assert.equal(g.filter((r) => r.match_sen > 0).length, MATCH_LIMITS.perNetworkPerDay)
  // ... and the pool's daily ceiling truncates the match that crosses it, then stops matching.
  const [{ today }] = await sql`SELECT COALESCE(SUM(match_sen), 0)::int AS today FROM donations
    WHERE match_pool_id = ${pool0.id} AND paid_at > now() - interval '1 day'`
  await sql`UPDATE match_pools SET daily_match_cap_sen = ${today + 700} WHERE id = ${pool0.id}`
  const d1 = `cs_test_${T}daily0001`, d2 = `cs_test_${T}daily0002`; sessions.push(d1, d2)
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session) VALUES (${PET}, 'once', 2000, ${d1}), (${PET}, 'once', 2000, ${d2})`
  await settlePaid(d1); await settlePaid(d2)
  const dm = await sql`SELECT match_sen FROM donations WHERE stripe_session IN (${d1}, ${d2}) ORDER BY stripe_session`
  assert.deepEqual(dm.map((r) => r.match_sen), [700, 0])
  await sql`UPDATE match_pools SET daily_match_cap_sen = ${pool0.daily_match_cap_sen} WHERE id = ${pool0.id}`

  // H. Portal: the session id alone (a shared thank-you URL) is not enough; the donor's own browser is.
  const key = 'ab'.repeat(16)
  const hSess = `cs_test_${T}portal0000`; sessions.push(hSess)
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session, owner_hash) VALUES (${PET}, 'monthly', 2000, ${hSess}, ${ownerHash(key)})`
  const ask = (v: V) => portal(req(v, '/api/portal', { method: 'POST', body: JSON.stringify({ sessionId: hSess }) }))
  assert.equal((await ask(visitor())).status, 403, 'no owner cookie')
  assert.equal((await ask({ ...visitor(), cookie: `fb_owner=${'cd'.repeat(16)}` })).status, 403, 'someone else\'s cookie')
  // the owner passes the gate (Stripe then reports this made-up session as unknown: 404, not 403)
  assert.equal((await ask({ ...visitor(), cookie: `x=1; fb_owner=${key}` })).status, 404)

  // I. Checkout flooding from one network with rotating user-agents: refused before any Stripe call.
  const iv = visitor('10.66.4'), inet = `net:${networkHash(req(iv, '/'))}`
  hashes.add(inet)
  for (let i = 0; i < CHECKOUT_LIMITS.networkPer10Min; i++) {
    await sql`INSERT INTO request_log (session_hash, path, method, status, kind) VALUES (${inet}, '/api/checkout', 'POST', 200, 'api')`
  }
  const ir = await checkout(req(track(iv), '/api/checkout', { method: 'POST', body: JSON.stringify({ petId: PET, amountRm: 20, mode: 'once', tipPct: 0 }) }))
  assert.equal(ir.status, 429)

  // J. Concurrency. 8 people on one network open one fresh link and all beacons arrive at once: exactly
  //    CAPS.networkCard are paid. 6 gifts from one network settle at once: exactly perNetworkPerDay are matched.
  const cardJ = await newLink(visitor(), PET)
  const jv = Array.from({ length: 8 }, () => visitor('10.66.5'))
  const jt: string[] = []
  for (const v of jv) jt.push(await visit(v, cardJ))
  const jr = await Promise.all(jv.map((v, i) => beaconFor(v, jt[i])))
  assert.equal(jr.filter((r) => r.verdict === 'credited').length, CAPS.networkCard, JSON.stringify(tally(jr)))
  const jNet = networkHash(req(visitor('10.66.6'), '/'))
  const jg: string[] = []
  for (let i = 0; i < 6; i++) {
    const s = `cs_test_${T}j${String(i).padStart(9, '0')}`; jg.push(s); sessions.push(s)
    await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session, network_hash) VALUES (${PET2}, 'once', 1000, ${s}, ${jNet})`
  }
  await Promise.all([...jg, ...jg].map((s) => settlePaid(s))) // every session twice, all at once
  const jm = await sql`SELECT match_sen FROM donations WHERE stripe_session = ANY(${jg})`
  assert.equal(jm.filter((r) => r.match_sen > 0).length, MATCH_LIMITS.perNetworkPerDay)
  const [{ booked }] = await sql`SELECT COALESCE(SUM(match_sen), 0)::int AS booked FROM donations WHERE stripe_session = ANY(${sessions})`
  const [pool1] = await sql`SELECT spent_sen FROM match_pools WHERE id = ${pool0.id}`
  assert.equal(pool1.spent_sen - pool0.spent_sen, booked, 'pool spend equals the matches booked on donations (nothing double-counted)')

  console.log(`PASS red team v2: UA rotation on one link (${CAPS.networkCard} paid) and across links (${CAPS.network}/network/day); ` +
    `pet ceiling (${CAPS.pet}/day); BotID blocks bounty, share and checkout; share spam (${SHARE_LIMITS.networkPerHour}/network/h); ` +
    `separate bounty and match budgets; match drain (${MATCH_LIMITS.perNetworkPerDay}/network/day + daily pool ceiling); ` +
    'portal needs the donor\'s browser; checkout flood refused; exact caps under concurrent beacons and settlements')
} finally {
  await sql`DELETE FROM donations WHERE stripe_session = ANY(${sessions})`
  await sql`DELETE FROM visits WHERE card_id IN (SELECT id FROM share_cards WHERE pet_id IN (${PET}, ${PET2}))`
  await sql`DELETE FROM share_cards WHERE pet_id IN (${PET}, ${PET2})`
  await sql`DELETE FROM request_log WHERE session_hash = ANY(${[...hashes]})`
  await sql`DELETE FROM pets WHERE id IN (${PET}, ${PET2})`
  await sql`UPDATE match_pools SET spent_sen = ${pool0.spent_sen}, bounty_spent_sen = ${pool0.bounty_spent_sen},
    daily_match_cap_sen = ${pool0.daily_match_cap_sen} WHERE id = ${pool0.id}`
  for (const p of [PET, PET2]) rmSync(join(PHOTOS, `${p}.jpg`), { force: true })
}
