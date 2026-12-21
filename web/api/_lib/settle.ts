// Ledger state transitions. Every function is idempotent: Stripe retries webhooks, donors refresh pages,
// and the thank-you page and the webhook may both report the same payment.
import { LOCKS, nextPet, sql } from './server.js'

/** Matching limits beyond the pool's own budget, ratio and per-gift cap: they stop a burst of gifts (free in
 *  Stripe test mode, or a stolen card in production) from draining a sponsor's pool. The donor is still thanked;
 *  the gift is simply not matched. */
import { HOLD_DAYS, MATCH_LIMITS } from '../../src/lib/limits.js'
export { MATCH_LIMITS }

/** A Checkout session was paid (one-time gift, Studio unlock, or the first month of a sponsorship). Called only
 *  after Stripe itself reports payment_status === 'paid'.
 *  One transaction: the paid flip, the match (and the pool debit), the bandit conversion and the sponsorship
 *  record all happen together or not at all. Settlements run one at a time, so a second call for the same
 *  session finds the row already paid and changes nothing. */
export async function settlePaid(sessionId: string, subscriptionId: string | null = null): Promise<void> {
  // The advisory lock serialises settlements, so the daily and per-network match ceilings below see every earlier
  // settlement (each statement in a READ COMMITTED transaction reads what committed before it started).
  await sql.transaction([sql`SELECT pg_advisory_xact_lock(${LOCKS.settle})`, sql`WITH
    pool AS (
      SELECT id, match_ratio, per_gift_cap_sen, budget_sen - spent_sen AS left_sen,
        daily_match_cap_sen - COALESCE((SELECT SUM(match_sen) FROM donations WHERE match_pool_id = match_pools.id
          AND paid_at > now() - interval '1 day'), 0) AS day_left_sen
      FROM match_pools WHERE active AND spent_sen < budget_sen ORDER BY id LIMIT 1 FOR UPDATE),
    cur AS (SELECT id, mode, amount_sen, network_hash FROM donations
      WHERE stripe_session = ${sessionId} AND status IN ('pending', 'expired')),
    m AS (
      SELECT cur.id, pool.id AS pool_id, CASE
          -- Studio unlocks are purchases, not gifts: never matched. Sponsorships: first month only (stated in the UI).
          WHEN cur.mode = 'studio' THEN 0
          WHEN cur.network_hash IS NOT NULL AND (SELECT count(*) FROM donations o WHERE o.network_hash = cur.network_hash
            AND o.match_sen > 0 AND o.paid_at > now() - interval '1 day') >= ${MATCH_LIMITS.perNetworkPerDay} THEN 0
          ELSE GREATEST(0, LEAST(ROUND(cur.amount_sen * pool.match_ratio)::int, pool.per_gift_cap_sen, pool.left_sen, pool.day_left_sen))
        END::int AS match_sen
      FROM cur LEFT JOIN pool ON true),
    d AS (
      UPDATE donations SET status = 'paid', paid_at = now(), settle_after = now() + make_interval(days => ${HOLD_DAYS}),
        match_sen = COALESCE(m.match_sen, 0), match_pool_id = CASE WHEN m.match_sen > 0 THEN m.pool_id END
      FROM m WHERE donations.id = m.id AND donations.status IN ('pending', 'expired')
      RETURNING donations.id, donations.pet_id, donations.mode, donations.amount_sen, donations.tip_sen,
        donations.ask_arm, donations.match_sen, donations.match_pool_id),
    spend AS (
      UPDATE match_pools SET spent_sen = spent_sen + d.match_sen FROM d
      WHERE match_pools.id = d.match_pool_id AND d.match_sen > 0 RETURNING match_pools.id),
    arm AS (
      -- M4 bandit: one conversion and its revenue for the arm this donor was shown (impressions: api/ask.ts)
      INSERT INTO ask_arms (arm, impressions, conversions, revenue_sen)
      SELECT d.ask_arm, 1, 1, d.amount_sen FROM d WHERE d.ask_arm IS NOT NULL AND d.mode <> 'studio'
      ON CONFLICT (arm) DO UPDATE SET conversions = ask_arms.conversions + 1,
        revenue_sen = ask_arms.revenue_sen + EXCLUDED.revenue_sen,
        impressions = GREATEST(ask_arms.impressions, ask_arms.conversions + 1)
      RETURNING arm),
    sp AS (
      INSERT INTO sponsorships (subscription_id, pet_id, first_pet_id, amount_sen, tip_sen)
      SELECT ${subscriptionId}::text, d.pet_id, d.pet_id, d.amount_sen, d.tip_sen FROM d
      WHERE d.mode = 'monthly' AND ${subscriptionId}::text IS NOT NULL
      ON CONFLICT (subscription_id) DO NOTHING RETURNING subscription_id, pet_id)
    INSERT INTO sponsorship_events (subscription_id, kind, to_pet_id, ref)
    SELECT sp.subscription_id, 'started', sp.pet_id, ${sessionId} FROM sp`])
}

/** A later month of a sponsorship was paid (Stripe invoice.paid, billing_reason = subscription_cycle).
 *  The gift goes to the pet the sponsorship currently follows. Returns false if the sponsorship is unknown. */
export async function recordRenewal(invoiceId: string, subscriptionId: string): Promise<boolean> {
  const [s] = await sql`SELECT 1 FROM sponsorships WHERE subscription_id = ${subscriptionId}`
  if (!s) return false
  await sql`WITH s AS (SELECT pet_id, amount_sen, tip_sen FROM sponsorships WHERE subscription_id = ${subscriptionId}),
    ins AS (
      INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, status, paid_at, settle_after)
      SELECT pet_id, 'monthly', amount_sen, tip_sen, ${invoiceId}, 'paid', now(), now() + make_interval(days => ${HOLD_DAYS}) FROM s
      ON CONFLICT (stripe_session) DO NOTHING RETURNING pet_id)
    INSERT INTO sponsorship_events (subscription_id, kind, to_pet_id, ref)
    SELECT ${subscriptionId}, 'renewed', pet_id, ${invoiceId} FROM ins`
  return true
}

export async function cancelSponsorship(subscriptionId: string): Promise<void> {
  await sql`WITH c AS (
      UPDATE sponsorships SET status = 'cancelled' WHERE subscription_id = ${subscriptionId} AND status = 'active'
      RETURNING subscription_id, pet_id)
    INSERT INTO sponsorship_events (subscription_id, kind, from_pet_id) SELECT subscription_id, 'cancelled', pet_id FROM c`
}

/** A pet was adopted: mark it, and move every active sponsorship to the next most overlooked pet.
 *  Each move (sponsorship + its audit event) is one atomic statement. Calling it again for an adopted pet resumes
 *  any rollover that was interrupted, so a crash part-way can never strand a sponsor on an adopted pet. */
export async function markAdopted(petId: string): Promise<{ adopted: boolean; rolledOver: number }> {
  const r = await sql`UPDATE pets SET adopted_at = now() WHERE id = ${petId} AND adopted_at IS NULL RETURNING id`
  const subs = await sql`SELECT s.subscription_id FROM sponsorships s JOIN pets p ON p.id = s.pet_id
    WHERE s.pet_id = ${petId} AND s.status = 'active' AND p.adopted_at IS NOT NULL ORDER BY s.created_at`
  let moved = 0
  for (const { subscription_id } of subs) {
    const to = await nextPet(petId)
    if (!to) break
    const u = await sql`WITH u AS (
        UPDATE sponsorships SET pet_id = ${to} WHERE subscription_id = ${subscription_id} AND pet_id = ${petId}
        AND status = 'active' RETURNING subscription_id)
      INSERT INTO sponsorship_events (subscription_id, kind, from_pet_id, to_pet_id)
      SELECT subscription_id, 'rolled_over', ${petId}, ${to} FROM u RETURNING id`
    if (u.length) moved++
  }
  return { adopted: r.length > 0, rolledOver: moved }
}

/** Recreate a session's pending ledger row from its Stripe metadata if the original insert was lost
 *  (e.g. the database was briefly unreachable after Stripe created the session). */
export async function ensureDonationRow(session: {
  id: string; metadata?: Record<string, string> | null
}): Promise<void> {
  const m = session.metadata ?? {}
  const amount = Number(m.amountSen), tip = Number(m.tipSen ?? 0)
  if (!m.petId || !Number.isInteger(amount) || amount <= 0) return
  const policy = m.askPolicy === 'thompson' || m.askPolicy === 'holdout' ? m.askPolicy : null
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, ask_arm, ask_policy)
    VALUES (${m.petId}, ${m.mode === 'monthly' || m.mode === 'studio' ? m.mode : 'once'}, ${amount}, ${Number.isInteger(tip) ? tip : 0},
            ${session.id}, ${m.arm || null}, ${policy})
    ON CONFLICT (stripe_session) DO NOTHING`
}
