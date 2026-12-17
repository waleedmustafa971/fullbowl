// Ledger state transitions. Every function is idempotent: Stripe retries webhooks, donors refresh pages,
// and the thank-you page and the webhook may both report the same payment.
import { nextPet, sql } from './server.js'

/** A Checkout session was paid (one-time gift, or the first month of a sponsorship). Called only after
 *  Stripe itself reports payment_status === 'paid'. */
export async function settlePaid(sessionId: string, subscriptionId: string | null = null): Promise<void> {
  // Flip pending -> paid exactly once; concurrent callers see 0 rows and do nothing.
  const updated = await sql`UPDATE donations
    SET status = 'paid', paid_at = now(), settle_after = now() + interval '7 days'
    WHERE stripe_session = ${sessionId} AND status IN ('pending', 'expired')
    RETURNING id, pet_id, mode, amount_sen, tip_sen, ask_arm`
  if (!updated.length) return
  const d = updated[0]

  // Studio unlocks are purchases, not gifts: never matched.
  if (d.mode === 'studio') return

  // Match the gift at the pool's ratio, capped per gift and by the budget left; the row lock makes it atomic.
  // Sponsorships are matched on their first month only (stated in the donate box).
  const pool = await sql`WITH p AS (
      SELECT id, LEAST(ROUND(${d.amount_sen}::int * match_ratio)::int, per_gift_cap_sen, budget_sen - spent_sen) AS m
      FROM match_pools WHERE active AND spent_sen < budget_sen ORDER BY id LIMIT 1 FOR UPDATE)
    UPDATE match_pools mp SET spent_sen = mp.spent_sen + p.m FROM p WHERE mp.id = p.id
    RETURNING mp.id, p.m`
  if (pool.length) {
    await sql`UPDATE donations SET match_sen = ${pool[0].m}, match_pool_id = ${pool[0].id} WHERE id = ${d.id}`
  }
  if (d.ask_arm) {
    // M4 bandit: one conversion and its revenue for the arm this donor was shown (impressions: api/ask.ts)
    await sql`INSERT INTO ask_arms (arm, impressions, conversions, revenue_sen) VALUES (${d.ask_arm}, 1, 1, ${d.amount_sen})
      ON CONFLICT (arm) DO UPDATE SET conversions = ask_arms.conversions + 1, revenue_sen = ask_arms.revenue_sen + ${d.amount_sen},
        impressions = GREATEST(ask_arms.impressions, ask_arms.conversions + 1)`
  }
  if (d.mode === 'monthly' && subscriptionId) {
    const s = await sql`INSERT INTO sponsorships (subscription_id, pet_id, first_pet_id, amount_sen, tip_sen)
      VALUES (${subscriptionId}, ${d.pet_id}, ${d.pet_id}, ${d.amount_sen}, ${d.tip_sen})
      ON CONFLICT (subscription_id) DO NOTHING RETURNING subscription_id`
    if (s.length) {
      await sql`INSERT INTO sponsorship_events (subscription_id, kind, to_pet_id, ref)
        VALUES (${subscriptionId}, 'started', ${d.pet_id}, ${sessionId})`
    }
  }
}

/** A later month of a sponsorship was paid (Stripe invoice.paid, billing_reason = subscription_cycle).
 *  The gift goes to the pet the sponsorship currently follows. Returns false if the sponsorship is unknown. */
export async function recordRenewal(invoiceId: string, subscriptionId: string): Promise<boolean> {
  const [s] = await sql`SELECT pet_id, amount_sen, tip_sen FROM sponsorships WHERE subscription_id = ${subscriptionId}`
  if (!s) return false
  const ins = await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, status, paid_at, settle_after)
    VALUES (${s.pet_id}, 'monthly', ${s.amount_sen}, ${s.tip_sen}, ${invoiceId}, 'paid', now(), now() + interval '7 days')
    ON CONFLICT (stripe_session) DO NOTHING RETURNING id`
  if (ins.length) {
    await sql`INSERT INTO sponsorship_events (subscription_id, kind, to_pet_id, ref)
      VALUES (${subscriptionId}, 'renewed', ${s.pet_id}, ${invoiceId})`
  }
  return true
}

export async function cancelSponsorship(subscriptionId: string): Promise<void> {
  const r = await sql`UPDATE sponsorships SET status = 'cancelled'
    WHERE subscription_id = ${subscriptionId} AND status = 'active' RETURNING pet_id`
  if (r.length) {
    await sql`INSERT INTO sponsorship_events (subscription_id, kind, from_pet_id)
      VALUES (${subscriptionId}, 'cancelled', ${r[0].pet_id})`
  }
}

/** A pet was adopted: mark it, and move every active sponsorship to the next most overlooked pet. */
export async function markAdopted(petId: string): Promise<{ adopted: boolean; rolledOver: number }> {
  const r = await sql`UPDATE pets SET adopted_at = now() WHERE id = ${petId} AND adopted_at IS NULL RETURNING id`
  if (!r.length) return { adopted: false, rolledOver: 0 }
  const subs = await sql`SELECT subscription_id FROM sponsorships WHERE pet_id = ${petId} AND status = 'active'`
  let moved = 0
  for (const { subscription_id } of subs) {
    const to = await nextPet(petId)
    if (!to) break
    const u = await sql`UPDATE sponsorships SET pet_id = ${to}
      WHERE subscription_id = ${subscription_id} AND pet_id = ${petId} RETURNING subscription_id`
    if (u.length) {
      await sql`INSERT INTO sponsorship_events (subscription_id, kind, from_pet_id, to_pet_id)
        VALUES (${subscription_id}, 'rolled_over', ${petId}, ${to})`
      moved++
    }
  }
  return { adopted: true, rolledOver: moved }
}

/** Recreate a session's pending ledger row from its Stripe metadata if the original insert was lost
 *  (e.g. the database was briefly unreachable after Stripe created the session). */
export async function ensureDonationRow(session: {
  id: string; metadata?: Record<string, string> | null
}): Promise<void> {
  const m = session.metadata ?? {}
  const amount = Number(m.amountSen), tip = Number(m.tipSen ?? 0)
  if (!m.petId || !Number.isInteger(amount) || amount <= 0) return
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, ask_arm)
    VALUES (${m.petId}, ${m.mode === 'monthly' || m.mode === 'studio' ? m.mode : 'once'}, ${amount}, ${Number.isInteger(tip) ? tip : 0},
            ${session.id}, ${m.arm || null})
    ON CONFLICT (stripe_session) DO NOTHING`
}
