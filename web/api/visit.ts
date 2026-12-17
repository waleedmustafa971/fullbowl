// POST /api/visit {t}: the landing page's script reports a visit after the page was visible for 5 seconds.
// Decides once per visit whether it unlocks the sponsor pool's bounty for the pet, in this order:
//   unknown token -> 404 | already decided -> same answer again | the visitor is not the one the token was issued
//   to -> bot (token_relay) | less than 5 s since the page was served -> bot (too_fast) | the sharer's own visit ->
//   self | Abuse Shield (_lib/abuseShield.ts) -> bot (no_page | no_assets | link_hopping | model) | Vercel BotID
//   browser challenge -> bot (botid) | pet adopted -> closed | daily caps (link, pet, network, network+link,
//   visitor) -> cap | sponsor's bounty budget left -> credited (held 7 days, like gifts).
// Network caps use the /24 or /64 network alone, so rotating user-agent strings does not reset them.
import { shield, visitSession } from './_lib/abuseShield.js'
import { bad, DWELL_MS, isBot, json, LOCKS, logRequest, networkHash, RM, safe, sql, visitorHash } from './_lib/server.js'

export const CAPS = {
  card: 50, // credited visits per share link per day
  pet: 100, // credited visits per pet per day, across all of its links (RM 20 at RM 0.20)
  network: 10, // credited visits per /24 (or /64) network per day, across all links
  networkCard: 3, // credited visits per network per link per day (a household, an office)
  visitor: 5, // credited visits per visitor (network + browser) per day, across all links
}

type Verdict = 'credited' | 'bot' | 'duplicate' | 'cap' | 'self'

/** Credited visits in the last 24 hours that count toward each cap (a SQL fragment). */
const capCounts = (cardId: string, petId: string, nh: string, vh: string) => sql`SELECT
    (SELECT count(*) FROM visits WHERE card_id = ${cardId} AND verdict = 'credited' AND decided_at > now() - interval '1 day')::int AS card,
    (SELECT count(*) FROM visits x JOIN share_cards sc ON sc.id = x.card_id
      WHERE sc.pet_id = ${petId} AND x.verdict = 'credited' AND x.decided_at > now() - interval '1 day')::int AS pet,
    (SELECT count(*) FROM visits WHERE network_hash = ${nh} AND verdict = 'credited' AND decided_at > now() - interval '1 day')::int AS network,
    (SELECT count(*) FROM visits WHERE network_hash = ${nh} AND card_id = ${cardId} AND verdict = 'credited'
      AND decided_at > now() - interval '1 day')::int AS network_card,
    (SELECT count(*) FROM visits WHERE visitor_hash = ${vh} AND verdict = 'credited' AND decided_at > now() - interval '1 day')::int AS visitor`

export const POST = safe(async (req: Request) => {
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return bad('invalid JSON') }
  const token = String(body.t ?? '')
  const [v] = /^[0-9a-f]{32}$/.test(token)
    ? await sql`SELECT v.id, v.card_id, v.visitor_hash, v.verdict, v.reason, v.credited_sen, v.created_at, c.sharer_hash,
          c.pet_id, p.name, p.adopted_at, p.listed, extract(epoch FROM now() - v.created_at)::float8 * 1000 AS age_ms,
          extract(epoch FROM v.created_at)::float8 AS created_s
        FROM visits v JOIN share_cards c ON c.id = v.card_id JOIN pets p ON p.id = c.pet_id WHERE v.token = ${token}`
    : []
  await logRequest(req, { path: '/api/visit', status: v ? 200 : 404, kind: 'api', bytes: 0 })
  if (!v) return bad('unknown visit', 404)
  const name = v.name as string
  // decided before: a reload or a second beacon gets the same outcome, worded as already counted
  if (v.verdict !== 'pending') return answer(v.verdict === 'credited' ? 'duplicate' : v.verdict, v.reason, name, v.credited_sen)

  const vh = visitorHash(req), nh = networkHash(req)
  const session = await visitSession(v.visitor_hash, Number(v.created_s))
  const sh = shield(session, v.card_id)
  const score = sh.score, features = sh.features

  let verdict: Verdict | null = null, reason = ''
  if (vh !== v.visitor_hash) [verdict, reason] = ['bot', 'token_relay']
  else if (Number(v.age_ms) < DWELL_MS) [verdict, reason] = ['bot', 'too_fast']
  else if (vh === v.sharer_hash) [verdict, reason] = ['self', 'self']
  else if (sh.reason !== 'ok') [verdict, reason] = ['bot', sh.reason]
  else if (await isBot(req)) [verdict, reason] = ['bot', 'botid']
  else if (v.adopted_at || !v.listed) [verdict, reason] = ['cap', 'closed']

  if (verdict === null) {
    // Credit atomically and exactly: under a lock (so concurrent beacons cannot overshoot a cap), the visit is
    // claimed and the sponsor's bounty budget debited in one statement, only if every daily cap still has room.
    const [, credited] = await sql.transaction([sql`SELECT pg_advisory_xact_lock(${LOCKS.bounty})`, sql`WITH
      c AS (${capCounts(v.card_id, v.pet_id, nh, vh)}),
      pool AS (
        SELECT id, bounty_sen FROM match_pools WHERE active AND bounty_budget_sen - bounty_spent_sen >= bounty_sen
        ORDER BY id LIMIT 1 FOR UPDATE),
      claim AS (
        UPDATE visits SET verdict = 'credited', reason = 'ok', decided_at = now(), bot_score = ${score}, network_hash = ${nh},
          features = ${features && JSON.stringify(features)}::jsonb, settle_after = now() + interval '7 days',
          credited_sen = (SELECT bounty_sen FROM pool), pool_id = (SELECT id FROM pool)
        WHERE id = ${v.id} AND verdict = 'pending' AND EXISTS (SELECT 1 FROM pool)
          AND (SELECT card < ${CAPS.card} AND pet < ${CAPS.pet} AND network < ${CAPS.network}
            AND network_card < ${CAPS.networkCard} AND visitor < ${CAPS.visitor} FROM c)
        RETURNING credited_sen, pool_id),
      spend AS (UPDATE match_pools mp SET bounty_spent_sen = mp.bounty_spent_sen + claim.credited_sen FROM claim
        WHERE mp.id = claim.pool_id RETURNING mp.id)
      SELECT credited_sen FROM claim`])
    if (credited.length) return answer('credited', 'ok', name, credited[0].credited_sen)
    // Not credited: say which limit was reached.
    const [c] = await sql`${capCounts(v.card_id, v.pet_id, nh, vh)}`
    reason = c.card >= CAPS.card ? 'link_daily_cap' : c.pet >= CAPS.pet ? 'pet_daily_cap'
      : c.network >= CAPS.network ? 'network_daily_cap' : c.network_card >= CAPS.networkCard ? 'network_link_daily_cap'
      : c.visitor >= CAPS.visitor ? 'visitor_daily_cap' : 'pool_empty'
    verdict = 'cap'
  }
  const done = await sql`UPDATE visits SET verdict = ${verdict}, reason = ${reason}, decided_at = now(), bot_score = ${score}, network_hash = ${nh},
      features = ${features && JSON.stringify(features)}::jsonb
    WHERE id = ${v.id} AND verdict = 'pending' RETURNING verdict, reason`
  if (done.length) return answer(verdict, reason, name, 0)
  const [now] = await sql`SELECT verdict, reason, credited_sen FROM visits WHERE id = ${v.id}` // decided concurrently
  return answer(now.verdict, now.reason, name, now.credited_sen)
})

function answer(verdict: string, reason: string | null, name: string, creditedSen: number) {
  const messages: Record<string, string> = {
    credited: `Thank you! Your visit unlocked RM ${RM(creditedSen).toFixed(2)} for ${name} from the sponsor.`,
    self: `This is your own share link, so it does not unlock a bounty. Send it to friends!`,
    duplicate: `You have already visited ${name}'s page; each visitor counts once.`,
    cap: reason === 'closed' ? `${name} has been adopted. Thank you for caring!`
      : reason === 'pool_empty' ? `The sponsor's budget for visits is used up. Your visit still helps ${name} get seen.`
      : `Today's limit for visit bounties has been reached. Your visit still helps ${name} get seen.`,
    bot: `We could not verify this visit, so no bounty was unlocked. Thanks for visiting ${name}!`,
  }
  return json({ verdict, message: messages[verdict] ?? 'Thanks for visiting!' })
}
