// Missions end to end through the real handlers (share link -> landing page -> beacon) against the real (Neon)
// database: every verdict path of api/visit.ts, the atomic pool debit, and Studio settlement. Uses its own test
// pets and visitors, and removes everything it created. Run: npx tsx --env-file=.env.test.local tests/missions.test.ts
import './_testdb.js'
import assert from 'node:assert/strict'
import { copyFileSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { sql, visitorHash } from '../api/_lib/server.js'

const { POST: share } = await import('../api/share.js')
const { GET: landing } = await import('../api/v.js')
const { POST: beacon } = await import('../api/visit.js')
const { settlePaid } = await import('../api/_lib/settle.js')

const T = `m${Date.now().toString(36)}`
const PET = `${T}a`.slice(0, 12), PET2 = `${T}b`.slice(0, 12)
const PHOTOS = join(process.cwd(), 'public', 'demo', 'pets')
let net = 0
const visitor = () => ({ ip: `10.${77 + (++net >> 8)}.${net & 255}.9`, ua: `Mozilla/5.0 (test ${T} ${net}) Chrome/131` })
type V = ReturnType<typeof visitor>
const req = (v: V, path: string, init: RequestInit = {}) => new Request(`http://localhost${path}`, {
  ...init, headers: { 'x-forwarded-for': v.ip, 'user-agent': v.ua, 'content-type': 'application/json', referer: 'http://localhost/', ...(init.headers ?? {}) } })
const hashes: string[] = []
const track = (v: V) => { hashes.push(visitorHash(req(v, '/'))); return v }

async function newLink(sharer: V, petId = PET): Promise<string> {
  const r = await share(req(sharer, '/api/share', { method: 'POST', body: JSON.stringify({ petId }) }))
  assert.equal(r.status, 200)
  return (await r.json()).id
}
/** What a browser does: the page, its stylesheet, script and photo. Returns the token from the page. */
async function open(v: V, card: string): Promise<string | null> {
  const html = await (await landing(req(v, `/api/v?id=${card}`))).text()
  for (const a of ['css', 'js', 'img']) await landing(req(v, `/api/v?id=${card}&a=${a}`))
  return html.match(/data-t="([0-9a-f]{32})"/)?.[1] ?? null
}
/** Pretend `s` seconds passed since the visitor's page was served (dwell), for the token and its requests. */
async function age(v: V, token: string, s: number) {
  await sql`UPDATE visits SET created_at = created_at - make_interval(secs => ${s}) WHERE token = ${token}`
  await sql`UPDATE request_log SET ts = ts - make_interval(secs => ${s}) WHERE session_hash = ${visitorHash(req(v, '/'))}`
}
const send = async (v: V, token: string) => (await beacon(req(v, '/api/visit', { method: 'POST', body: JSON.stringify({ t: token }) }))).json()

const [pool0] = await sql`SELECT id, spent_sen, bounty_spent_sen, bounty_sen FROM match_pools WHERE active ORDER BY id LIMIT 1`
const photo = readdirSync(PHOTOS).find((f) => f.endsWith('.jpg'))!
try {
  await sql`INSERT INTO pets (id, name, long_stay, goal_sen) VALUES (${PET}, 'Test M', 0.5, 50000), (${PET2}, 'Test N', 0.5, 50000)`
  copyFileSync(join(PHOTOS, photo), join(PHOTOS, `${PET}.jpg`))
  copyFileSync(join(PHOTOS, photo), join(PHOTOS, `${PET2}.jpg`))
  const sharer = track(visitor())
  const card = await newLink(sharer)
  assert.equal(await newLink(sharer), card, 'sharing the same pet again returns the same link')

  // 1. A human-like visit, reported before 5 s have passed: refused (too_fast). The server checks the time itself.
  const early = track(visitor())
  const t1 = (await open(early, card))!
  assert.ok(t1, 'landing page embeds a token')
  assert.equal((await send(early, t1)).verdict, 'bot')
  assert.equal((await sql`SELECT reason FROM visits WHERE token = ${t1}`)[0].reason, 'too_fast')

  // 2. A human-like visit after the dwell time: credited, the BOUNTY budget debited by exactly one bounty (the match
  //    budget is untouched), held 7 days.
  const human = track(visitor())
  const t2 = (await open(human, card))!
  await age(human, t2, 6)
  const r2 = await send(human, t2)
  assert.equal(r2.verdict, 'credited', JSON.stringify(r2))
  const [pool1] = await sql`SELECT spent_sen, bounty_spent_sen FROM match_pools WHERE id = ${pool0.id}`
  assert.equal(pool1.bounty_spent_sen - pool0.bounty_spent_sen, pool0.bounty_sen)
  assert.equal(pool1.spent_sen, pool0.spent_sen, 'bounties never use the match budget')
  const [v2] = await sql`SELECT credited_sen, settle_after > now() + interval '6 days' AS held, features FROM visits WHERE token = ${t2}`
  assert.equal(v2.credited_sen, pool0.bounty_sen)
  assert.ok(v2.held && v2.features.n_requests === 4, 'held 7 days; scored features (page + 3 assets) stored for audit')

  // 3. The same visitor again (reload, or a second beacon): counted once.
  assert.equal(await open(human, card), t2, 'a reload reuses the token')
  assert.equal((await send(human, t2)).verdict, 'duplicate')

  // 4. The sharer opening their own link: no bounty.
  const t4 = (await open(sharer, card))!
  await age(sharer, t4, 6)
  assert.equal((await send(sharer, t4)).verdict, 'self')

  // 5. A token issued to one visitor and reported by another (a relay farm): refused.
  const victim = track(visitor()), relay = track(visitor())
  const t5 = (await open(victim, card))!
  await age(victim, t5, 6)
  assert.deepEqual([(await send(relay, t5)).verdict, (await sql`SELECT reason FROM visits WHERE token = ${t5}`)[0].reason], ['bot', 'token_relay'])

  // 6. A scripted visitor cycling through 40 share links in seconds, then completing one visit "properly":
  //    dwell, token and caps all pass; the Abuse Shield must stop it (link hopping).
  const cards = [card]
  for (let i = 0; i < 39; i++) cards.push(await newLink(track(visitor()), i % 2 ? PET : PET2))
  const farm = track(visitor())
  for (const c of cards) await landing(req(farm, `/api/v?id=${c}`))
  const t6 = (await open(farm, cards[1]))!
  await age(farm, t6, 6)
  const r6 = await send(farm, t6)
  const [v6] = await sql`SELECT verdict, reason, bot_score FROM visits WHERE token = ${t6}`
  assert.deepEqual([v6.verdict, v6.reason], ['bot', 'link_hopping'], `bot score ${v6.bot_score}`)
  assert.equal(r6.verdict, 'bot')

  // 6b. A script that fetches the page HTML only (no stylesheet, script or photo), waits, and posts the beacon.
  const curl = track(visitor())
  const html = await (await landing(req(curl, `/api/v?id=${card}`))).text()
  const t6b = html.match(/data-t="([0-9a-f]{32})"/)![1]
  await age(curl, t6b, 6)
  assert.equal((await send(curl, t6b)).verdict, 'bot')
  assert.equal((await sql`SELECT reason FROM visits WHERE token = ${t6b}`)[0].reason, 'no_assets')

  // 7. Daily cap per visitor: after 5 credited visits today, the next is not paid.
  const busy = track(visitor())
  const bh = visitorHash(req(busy, '/'))
  for (let i = 0; i < 5; i++) {
    await sql`INSERT INTO visits (card_id, visitor_hash, verdict, credited_sen, decided_at, token)
      VALUES (${cards[2 + i]}, ${bh}, 'credited', 0, now(), ${`${T}cap${i}`})`
  }
  const t7 = (await open(busy, card))!
  await age(busy, t7, 6)
  assert.deepEqual([(await send(busy, t7)).verdict, (await sql`SELECT reason FROM visits WHERE token = ${t7}`)[0].reason], ['cap', 'visitor_daily_cap'])

  // 8. The pet is adopted between landing and beacon: no bounty; the landing page then shows the good news.
  const late = track(visitor())
  const t8 = (await open(late, card))!
  await sql`UPDATE pets SET adopted_at = now() WHERE id = ${PET}`
  await age(late, t8, 6)
  assert.deepEqual([(await send(late, t8)).verdict, (await sql`SELECT reason FROM visits WHERE token = ${t8}`)[0].reason], ['cap', 'closed'])
  const after = track(visitor())
  assert.equal(await open(after, card), null, 'no token is issued for an adopted pet')

  // 9. Unknown and malformed tokens / links.
  assert.equal((await beacon(req(after, '/api/visit', { method: 'POST', body: JSON.stringify({ t: 'f'.repeat(32) }) }))).status, 404)
  assert.equal((await landing(req(after, '/api/v?id=notalink!'))).status, 404)

  // 10. Exactly one bounty was paid in this whole test.
  const [pool2] = await sql`SELECT spent_sen, bounty_spent_sen FROM match_pools WHERE id = ${pool0.id}`
  assert.equal(pool2.bounty_spent_sen - pool0.bounty_spent_sen, pool0.bounty_sen)

  // 11. A Pawtrait Studio unlock settles without a sponsor match and without touching the pool.
  const sess = `cs_test_${T}studio000`
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session) VALUES (${PET2}, 'studio', 250, 250, ${sess})`
  await settlePaid(sess)
  const [st] = await sql`SELECT status, match_sen FROM donations WHERE stripe_session = ${sess}`
  assert.deepEqual([st.status, st.match_sen], ['paid', 0])
  assert.equal((await sql`SELECT spent_sen FROM match_pools WHERE id = ${pool0.id}`)[0].spent_sen, pool2.spent_sen)

  console.log('PASS missions: too-fast refused; dwell visit credited once (atomic pool debit, 7-day hold, audit features); ' +
    'reload/duplicate; self-visit; token relay; Abuse Shield stops a 40-link farm and an HTML-only script; daily cap; adopted pet; ' +
    'bad tokens; Studio unlock settles unmatched')
} finally {
  await sql`DELETE FROM donations WHERE stripe_session LIKE ${'%' + T + '%'}`
  await sql`DELETE FROM visits WHERE card_id IN (SELECT id FROM share_cards WHERE pet_id IN (${PET}, ${PET2}))`
  await sql`DELETE FROM share_cards WHERE pet_id IN (${PET}, ${PET2})`
  await sql`DELETE FROM request_log WHERE session_hash = ANY(${hashes})`
  await sql`DELETE FROM pets WHERE id IN (${PET}, ${PET2})`
  await sql`UPDATE match_pools SET spent_sen = ${pool0.spent_sen}, bounty_spent_sen = ${pool0.bounty_spent_sen} WHERE id = ${pool0.id}`
  for (const p of [PET, PET2]) rmSync(join(PHOTOS, `${p}.jpg`), { force: true })
}
