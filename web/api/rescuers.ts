// GET  /api/rescuers                                   -> verified rescuers (public); ?all=1 with the shelter key adds
//                                                         applicants and their checklists
// POST /api/rescuers {action:'apply', name, kind, state} -> a rescuer opts in to FullBowl payouts (status: applied)
// POST /api/rescuers {action:'verify', id, checks}      -> staff record the checklist; verified only when all pass (key)
// POST /api/rescuers {action:'suspend', id}             -> staff stop payouts to a rescuer (key)
// GET  /api/rescuers?view=payouts..., POST {action:'run'} -> payout statements and runs (api/_lib/payoutsApi.ts); kept
//                                                         in this function because the Vercel plan allows 12 functions
import { randomBytes } from 'node:crypto'
import { RESCUER_LIMITS } from '../src/lib/limits.js'
import { CHECKLIST, MY_STATES, validRescuerName } from '../src/lib/rescuers.js'
import { payoutsGet, payoutsRun } from './_lib/payoutsApi.js'
import { bad, isBot, isShelter, json, networkHash, safe, sql } from './_lib/server.js'

export { RESCUER_LIMITS }
const ID = /^[ar][0-9a-f]{10}$/

export const GET = safe(async (req: Request) => {
  const q = new URL(req.url).searchParams
  if (q.get('view') === 'payouts') return payoutsGet(req)
  const all = q.get('all') === '1'
  if (all && !isShelter(req)) return bad('shelter key required', 401)
  const rows = await sql`SELECT r.id, r.name, r.kind, r.state, r.status, r.checks, r.demo, r.applied_at, r.verified_at,
      (SELECT count(*) FROM pets p WHERE p.rescuer_id = r.id AND p.listed)::int AS pets
    FROM rescuers r WHERE ${all} OR r.status = 'verified' ORDER BY (r.status = 'applied') DESC, r.applied_at DESC, r.name`
  return json({ rescuers: rows.map((r) => ({ id: r.id, name: r.name, kind: r.kind, state: r.state, status: r.status, demo: r.demo,
    pets: r.pets, appliedAt: r.applied_at, verifiedAt: r.verified_at, ...(all ? { checks: r.checks } : {}) })) })
})

export const POST = safe(async (req: Request) => {
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return bad('invalid JSON') }

  if (body.action === 'apply') {
    if (await isBot(req)) return bad('automated request', 403)
    const name = String(body.name ?? '').trim(), kind = String(body.kind ?? ''), state = String(body.state ?? '')
    if (!validRescuerName(name)) return bad('use a display name of 3 to 60 letters, without contact details')
    if (kind !== 'shelter' && kind !== 'individual') return bad('kind must be shelter or individual')
    if (!(MY_STATES as readonly string[]).includes(state)) return bad('unknown state')
    const net = networkHash(req)
    const [c] = await sql`SELECT count(*)::int AS n FROM rescuers WHERE network_hash = ${net} AND applied_at > now() - interval '1 day'`
    if (c.n >= RESCUER_LIMITS.applicationsPerNetworkPerDay) return bad('too many applications from this network today', 429)
    const id = `a${randomBytes(5).toString('hex')}`
    await sql`INSERT INTO rescuers (id, name, kind, state, network_hash) VALUES (${id}, ${name}, ${kind}, ${state}, ${net})`
    return json({ id, status: 'applied' })
  }

  if (!isShelter(req)) return bad('shelter key required', 401)
  if (body.action === 'run') return payoutsRun()
  const id = String(body.id ?? '')
  if (!ID.test(id)) return bad('unknown rescuer', 404)
  if (body.action === 'verify') {
    const given = (body.checks ?? {}) as Record<string, unknown>
    const checks = Object.fromEntries(CHECKLIST.map((c) => [c.key, given[c.key] === true]))
    const pass = Object.values(checks).every(Boolean)
    const [r] = await sql`UPDATE rescuers SET checks = ${JSON.stringify(checks)}::jsonb,
        status = CASE WHEN ${pass} THEN 'verified' ELSE 'applied' END,
        verified_at = CASE WHEN ${pass} THEN COALESCE(verified_at, now()) ELSE NULL END
      WHERE id = ${id} RETURNING id, status, checks`
    if (!r) return bad('unknown rescuer', 404)
    return json({ id: r.id, status: r.status, checks: r.checks, missing: CHECKLIST.filter((c) => !checks[c.key]).map((c) => c.key) })
  }
  if (body.action === 'suspend') {
    const [r] = await sql`UPDATE rescuers SET status = 'suspended' WHERE id = ${id} RETURNING id, status`
    if (!r) return bad('unknown rescuer', 404)
    return json({ id: r.id, status: r.status })
  }
  return bad('unknown action')
})
