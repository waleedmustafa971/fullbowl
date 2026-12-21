// Payout statements and runs, served by api/rescuers.ts (one serverless function for everything about rescuers):
// GET  /api/rescuers?view=payouts                       -> where the money is, per rescuer: held, releasable, awaiting
//                                                         verification, paid (public: pseudonymous rescuers, totals only)
// GET  /api/rescuers?view=payouts&rescuer=ID&format=csv -> that rescuer's item-level statement (shelter key)
// GET  /api/rescuers?view=payouts&all=1                 -> also list applicants (shelter key)
// POST /api/rescuers {action: 'run'}                    -> simulated payout run for every verified rescuer (shelter key)
import { items, runPayouts, statement } from './payouts.js'
import { bad, isShelter, json, RM, sql } from './server.js'

const csvCell = (v: unknown) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s }

export async function payoutsGet(req: Request): Promise<Response> {
  const q = new URL(req.url).searchParams
  const rescuer = q.get('rescuer')
  if (rescuer !== null) {
    if (!isShelter(req)) return bad('shelter key required', 401)
    if (!/^[ar][0-9a-f]{10}$/.test(rescuer)) return bad('unknown rescuer', 404)
    const [r] = await sql`SELECT id, name FROM rescuers WHERE id = ${rescuer}`
    if (!r) return bad('unknown rescuer', 404)
    const rows = await items(rescuer)
    const head = ['item', 'date', 'pet_id', 'pet', 'kind', 'gift_rm', 'match_rm', 'bounty_rm', 'release_after', 'state', 'payout_id']
    const lines = rows.map((i) => [i.item_id, new Date(i.at).toISOString(), i.pet_id, i.pet_name, i.kind, RM(i.gift_sen), RM(i.match_sen),
      RM(i.bounty_sen), i.settle_after ? new Date(i.settle_after).toISOString() : '', i.state, i.payout_id ?? ''].map(csvCell).join(','))
    return new Response([head.join(','), ...lines].join('\n') + '\n', { headers: {
      'content-type': 'text/csv; charset=utf-8', 'cache-control': 'no-store',
      'content-disposition': `attachment; filename="fullbowl-statement-${rescuer}.csv"` } })
  }
  const all = q.get('all') === '1'
  if (all && !isShelter(req)) return bad('shelter key required', 401)
  // Totals always cover every item. In public, only verified rescuers are named: applicants and suspended rescuers
  // are folded into one row, so a review in progress is not announced.
  let rows = await statement(true)
  if (!all) {
    const named = rows.filter((r) => r.status === 'verified' || r.rescuerId === null)
    const rest = rows.filter((r) => !named.includes(r))
    const add = (k: 'heldSen' | 'releasableSen' | 'awaitingSen' | 'paidSen') => rest.reduce((s, r) => s + r[k], 0)
    rows = rest.some((r) => r.heldSen + r.awaitingSen + r.paidSen > 0) ? [...named, {
      rescuerId: null, name: `Rescuers not verified (${rest.length})`, kind: '', state: '', status: 'unverified', demo: false,
      pets: rest.reduce((s, r) => s + r.pets, 0), heldSen: add('heldSen'), releasableSen: add('releasableSen'),
      awaitingSen: add('awaitingSen'), paidSen: add('paidSen'), payouts: rest.reduce((s, r) => s + r.payouts, 0) }] : named
  }
  const recent = await sql`SELECT p.id, p.rescuer_id, r.name, p.amount_sen, p.items, p.status, p.created_at
    FROM payouts p JOIN rescuers r ON r.id = p.rescuer_id WHERE ${all} OR r.status = 'verified' ORDER BY p.id DESC LIMIT 20`
  const sum = (k: 'heldSen' | 'releasableSen' | 'awaitingSen' | 'paidSen') => RM(rows.reduce((s, r) => s + r[k], 0))
  return json({
    totals: { heldRm: sum('heldSen'), releasableRm: sum('releasableSen'), awaitingRm: sum('awaitingSen'), paidRm: sum('paidSen') },
    rescuers: rows.map(({ heldSen, releasableSen, awaitingSen, paidSen, ...r }) => ({ ...r,
      heldRm: RM(heldSen), releasableRm: RM(releasableSen), awaitingRm: RM(awaitingSen), paidRm: RM(paidSen) })),
    recentPayouts: recent.map((p) => ({ id: Number(p.id), rescuerId: p.rescuer_id, name: p.name, amountRm: RM(p.amount_sen),
      items: p.items, status: p.status, at: p.created_at })),
  })
}

/** Simulated payout run for every verified rescuer. The caller (api/rescuers.ts) has checked the shelter key. */
export async function payoutsRun(): Promise<Response> {
  const paid = await runPayouts()
  return json({ simulated: true, payouts: paid.map((p) => ({ ...p, amountRm: RM(p.amountSen) })),
    totalRm: RM(paid.reduce((s, p) => s + p.amountSen, 0)) })
}
