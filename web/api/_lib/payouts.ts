// Rescuer payouts. A gift, its sponsor match, or a mission bounty is an "item". An item is
//   held                   during the hold period after payment (HOLD_DAYS),
//   releasable             after it, if the pet's rescuer is verified,
//   awaiting verification  after it, if the rescuer is not (yet) verified or is suspended,
//   paid                   once a payout run has included it (items point at their payout, so never twice).
// Tips and Studio platform shares belong to PetFinder.my and are never items.
import { LOCKS, sql } from './server.js'

/** Every item, with its rescuer and state. One query, used by the statement, the CSV and the tests. */
const ITEMS = sql`
  SELECT i.*, p.name AS pet_name, p.rescuer_id, r.status AS rescuer_status,
    CASE WHEN i.payout_id IS NOT NULL THEN 'paid'
         WHEN COALESCE(i.settle_after, 'infinity') > now() THEN 'held'
         WHEN r.status = 'verified' THEN 'releasable'
         ELSE 'awaiting_verification' END AS state
  FROM (
    SELECT 'd' || d.id AS item_id, d.pet_id, d.mode AS kind, d.paid_at AS at, d.amount_sen AS gift_sen, d.match_sen,
      0 AS bounty_sen, d.settle_after, d.payout_id
      FROM donations d WHERE d.status = 'paid'
    UNION ALL
    SELECT 'v' || v.id, c.pet_id, 'bounty', v.decided_at, 0, 0, v.credited_sen, v.settle_after, v.payout_id
      FROM visits v JOIN share_cards c ON c.id = v.card_id WHERE v.verdict = 'credited' AND v.credited_sen > 0
  ) i
  JOIN pets p ON p.id = i.pet_id
  LEFT JOIN rescuers r ON r.id = p.rescuer_id`

export interface StatementRow {
  rescuerId: string | null; name: string; kind: string; state: string; status: string; demo: boolean; pets: number
  heldSen: number; releasableSen: number; awaitingSen: number; paidSen: number; payouts: number
}

/** Per-rescuer totals by state, largest first. Rescuers who are still applicants appear only when asked for. */
export async function statement(includeApplicants = false): Promise<StatementRow[]> {
  const rows = await sql`
    WITH items AS (${ITEMS}),
    t AS (SELECT rescuer_id,
        SUM(gift_sen + match_sen + bounty_sen) FILTER (WHERE state = 'held')::int AS held,
        SUM(gift_sen + match_sen + bounty_sen) FILTER (WHERE state = 'releasable')::int AS releasable,
        SUM(gift_sen + match_sen + bounty_sen) FILTER (WHERE state = 'awaiting_verification')::int AS awaiting,
        SUM(gift_sen + match_sen + bounty_sen) FILTER (WHERE state = 'paid')::int AS paid
      FROM items GROUP BY rescuer_id)
    SELECT r.id, r.name, r.kind, r.state, r.status, r.demo,
      (SELECT count(*) FROM pets WHERE rescuer_id = r.id AND listed)::int AS pets,
      (SELECT count(*) FROM payouts WHERE rescuer_id = r.id)::int AS payouts,
      COALESCE(t.held, 0) AS held, COALESCE(t.releasable, 0) AS releasable,
      COALESCE(t.awaiting, 0) AS awaiting, COALESCE(t.paid, 0) AS paid
    FROM rescuers r LEFT JOIN t ON t.rescuer_id = r.id
    WHERE ${includeApplicants} OR r.status <> 'applied'
    UNION ALL
    SELECT NULL, 'No rescuer on file', '', '', 'unassigned', false, 0, 0,
      COALESCE(held, 0), COALESCE(releasable, 0), COALESCE(awaiting, 0), COALESCE(paid, 0)
    FROM t WHERE rescuer_id IS NULL`
  return rows.map((r) => ({
    rescuerId: r.id, name: r.name, kind: r.kind, state: r.state, status: r.status, demo: r.demo, pets: r.pets,
    heldSen: r.held, releasableSen: r.releasable, awaitingSen: r.awaiting, paidSen: r.paid, payouts: r.payouts,
  })).sort((a, b) => (b.heldSen + b.releasableSen + b.awaitingSen + b.paidSen) - (a.heldSen + a.releasableSen + a.awaitingSen + a.paidSen)
    || a.name.localeCompare(b.name))
}

/** One rescuer's items, newest first (for the CSV statement). */
export async function items(rescuerId: string) {
  return sql`WITH items AS (${ITEMS}) SELECT * FROM items WHERE rescuer_id = ${rescuerId} ORDER BY at DESC, item_id`
}

export interface Payout { id: number; rescuerId: string; amountSen: number; giftsSen: number; matchesSen: number; bountiesSen: number; items: number }

/** Pay every verified rescuer everything releasable, in one transaction. Runs are serialised by an advisory lock,
 *  so two runs at once cannot pay the same item twice: the second sees the first one's payout ids. Simulated in the
 *  demo: a payout row records what would be sent; no money moves. */
export async function runPayouts(): Promise<Payout[]> {
  const [, rows] = await sql.transaction([sql`SELECT pg_advisory_xact_lock(${LOCKS.payout})`, sql`WITH
    items AS (${ITEMS}),
    due AS (SELECT * FROM items WHERE state = 'releasable'),
    tot AS (SELECT rescuer_id, SUM(gift_sen)::int AS gifts, SUM(match_sen)::int AS matches, SUM(bounty_sen)::int AS bounties,
        count(*)::int AS n FROM due GROUP BY rescuer_id HAVING SUM(gift_sen + match_sen + bounty_sen) > 0),
    po AS (INSERT INTO payouts (rescuer_id, amount_sen, gifts_sen, matches_sen, bounties_sen, items)
      SELECT rescuer_id, gifts + matches + bounties, gifts, matches, bounties, n FROM tot RETURNING *),
    ud AS (UPDATE donations d SET payout_id = po.id FROM due JOIN po ON po.rescuer_id = due.rescuer_id
      WHERE due.item_id = 'd' || d.id AND d.payout_id IS NULL RETURNING d.id),
    uv AS (UPDATE visits v SET payout_id = po.id FROM due JOIN po ON po.rescuer_id = due.rescuer_id
      WHERE due.item_id = 'v' || v.id AND v.payout_id IS NULL RETURNING v.id)
    -- Every counted item must be marked with its payout, or the division by zero aborts and rolls back the run.
    SELECT po.*, 1 / ((SELECT count(*) FROM ud) + (SELECT count(*) FROM uv) = (SELECT COALESCE(SUM(items), 0) FROM po))::int AS ok
    FROM po ORDER BY po.id`])
  return (rows as Record<string, any>[]).map((r) => ({ id: Number(r.id), rescuerId: r.rescuer_id, amountSen: r.amount_sen, giftsSen: r.gifts_sen,
    matchesSen: r.matches_sen, bountiesSen: r.bounties_sen, items: r.items }))
}

/** The platform fee a sponsor is invoiced on top of what its pool spent (matches + bounties). Pets keep the full
 *  match and bounty; the fee is PetFinder.my revenue. */
export const sponsorFeeSen = (spentSen: number, bountySpentSen: number, feeBp: number) =>
  Math.round(((spentSen + bountySpentSen) * feeBp) / 10000)
