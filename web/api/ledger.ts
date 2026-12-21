// GET /api/ledger            -> platform totals, per-pet funding and adoption status (feed + dashboard)
// GET /api/ledger?pet=ID     -> one pet: raised so far (gifts + matches), current goal, sponsors, adoption status
import { HOLDOUT_SHARE } from './_lib/askBandit.js'
import { sponsorFeeSen } from './_lib/payouts.js'
import { bad, getPet, json, RM, safe, sql } from './_lib/server.js'

export const GET = safe(async (req: Request) => {
  // Read-only: abandoned checkouts are marked expired by the daily job (api/cron.ts); totals count paid rows only.
  const petId = new URL(req.url).searchParams.get('pet')
  if (petId !== null) {
    const pet = await getPet(petId)
    if (!pet) return bad('unknown pet', 404)
    const [r] = await sql`SELECT COALESCE(SUM(amount_sen + match_sen), 0)::int AS raised,
        COUNT(*) FILTER (WHERE mode <> 'studio')::int AS gifts
      FROM donations WHERE pet_id = ${pet.id} AND status = 'paid'`
    const [s] = await sql`SELECT COUNT(*)::int AS n FROM sponsorships WHERE pet_id = ${pet.id} AND status = 'active'`
    const [b] = await sql`SELECT COALESCE(SUM(v.credited_sen), 0)::int AS sen, COUNT(*) FILTER (WHERE v.verdict = 'credited')::int AS n
      FROM visits v JOIN share_cards c ON c.id = v.card_id WHERE c.pet_id = ${pet.id}`
    return json({ petId: pet.id, raisedRm: RM(r.raised + b.sen), goalRm: RM(pet.goal_sen), goalExtensions: pet.extensions,
      gifts: r.gifts, verifiedVisits: b.n, monthlySponsors: s.n, adoptedAt: pet.adopted_at })
  }

  // Gifts (one-off + monthly) and Pawtrait Studio unlocks are reported separately; both reach the pets' totals.
  const [t] = await sql`SELECT
      COALESCE(SUM(amount_sen) FILTER (WHERE mode <> 'studio'), 0)::int AS donated,
      COALESCE(SUM(match_sen), 0)::int AS matched,
      COALESCE(SUM(tip_sen) FILTER (WHERE mode <> 'studio'), 0)::int AS tips,
      COALESCE(SUM(amount_sen + match_sen) FILTER (WHERE settle_after <= now()), 0)::int AS settled,
      COUNT(*) FILTER (WHERE mode <> 'studio')::int AS gifts,
      COUNT(*) FILTER (WHERE mode = 'studio')::int AS studio_n,
      COALESCE(SUM(amount_sen) FILTER (WHERE mode = 'studio'), 0)::int AS studio_pets,
      COALESCE(SUM(tip_sen) FILTER (WHERE mode = 'studio'), 0)::int AS studio_platform
    FROM donations WHERE status = 'paid'`
  const [sp] = await sql`SELECT
      COUNT(*) FILTER (WHERE status = 'active')::int AS active,
      (SELECT COUNT(*)::int FROM sponsorship_events WHERE kind = 'rolled_over') AS rollovers,
      (SELECT COUNT(*)::int FROM sponsorship_events WHERE kind = 'renewed') AS renewals
    FROM sponsorships`
  const [v] = await sql`SELECT
      COUNT(*) FILTER (WHERE verdict = 'credited')::int AS credited,
      COUNT(*) FILTER (WHERE verdict = 'bot')::int AS blocked,
      COALESCE(SUM(credited_sen), 0)::int AS bounties,
      COALESCE(SUM(credited_sen) FILTER (WHERE settle_after <= now()), 0)::int AS bounties_settled
    FROM visits`
  const pools = await sql`SELECT brand, budget_sen, spent_sen, bounty_sen, bounty_budget_sen, bounty_spent_sen, daily_match_cap_sen,
      match_ratio, per_gift_cap_sen, platform_fee_bp, simulated FROM match_pools WHERE active ORDER BY id`
  // every funded pet (the catalogue is small); the feed shows each card's progress from this list
  // gifts, matches, Studio shares and mission bounties all count toward a pet's care goal
  const byPet = await sql`SELECT pet_id, SUM(sen)::int AS raised, SUM(gifts)::int AS gifts FROM (
      SELECT pet_id, amount_sen + match_sen AS sen, (mode <> 'studio')::int AS gifts FROM donations WHERE status = 'paid'
      UNION ALL
      SELECT c.pet_id, v.credited_sen, 0 FROM visits v JOIN share_cards c ON c.id = v.card_id WHERE v.verdict = 'credited'
    ) x GROUP BY pet_id ORDER BY raised DESC`
  const adopted = await sql`SELECT id FROM pets WHERE adopted_at IS NOT NULL`
  // goals that have grown past the catalogue's (pets still waiting after day 100: api/cron.ts)
  const extended = await sql`SELECT id, goal_sen FROM pets WHERE extensions > 0 ORDER BY id`
  // Live checks after launch. (1) Suggested amounts: the 10% uniform holdout against Thompson sampling, per
  // impression (api/_lib/askBandit.ts). (2) Calibration: pets listed at least 100 days ago, the long-stay probability
  // predicted at listing vs the share actually still waiting at day 100.
  const askImp = await sql`SELECT policy, count(*)::int AS n FROM ask_impressions GROUP BY policy`
  const askPaid = await sql`SELECT ask_policy AS policy, count(*)::int AS gifts, COALESCE(SUM(amount_sen), 0)::int AS sen
    FROM donations WHERE status = 'paid' AND mode <> 'studio' AND ask_policy IS NOT NULL GROUP BY ask_policy`
  const [cal] = await sql`SELECT count(*)::int AS n, AVG(listed_long_stay)::float AS predicted,
      AVG(CASE WHEN adopted_at IS NULL OR adopted_at > listed_at + interval '100 days' THEN 1 ELSE 0 END)::float AS observed,
      (SELECT min(listed_at) + interval '100 days' FROM pets WHERE listed_long_stay IS NOT NULL AND (listed OR adopted_at IS NOT NULL)) AS first_due
    FROM pets WHERE listed_long_stay IS NOT NULL AND (listed OR adopted_at IS NOT NULL) -- unlisted, never adopted: outcome unknown
      AND listed_at <= now() - interval '100 days'`
  const askGroup = (policy: string) => {
    const imp = askImp.find((r) => r.policy === policy)?.n ?? 0, paid = askPaid.find((r) => r.policy === policy)
    return { impressions: imp, gifts: paid?.gifts ?? 0, revenueRm: RM(paid?.sen ?? 0),
      rmPerImpression: imp ? Math.round((paid?.sen ?? 0) / imp) / 100 : null }
  }
  const fee = (p: Record<string, any>) => sponsorFeeSen(p.spent_sen, p.bounty_spent_sen, p.platform_fee_bp)
  return json({
    donatedRm: RM(t.donated), matchedRm: RM(t.matched), platformTipsRm: RM(t.tips),
    settledToSheltersRm: RM(t.settled + v.bounties_settled), gifts: t.gifts,
    sponsorFeesRm: RM(pools.reduce((s, p) => s + fee(p), 0)),
    studioUnlocks: t.studio_n, studioToPetsRm: RM(t.studio_pets), studioToPlatformRm: RM(t.studio_platform),
    monthlySponsors: sp.active, sponsorshipRenewals: sp.renewals, sponsorshipRollovers: sp.rollovers,
    verifiedVisits: v.credited, botVisitsBlocked: v.blocked, missionBountiesRm: RM(v.bounties),
    pools: pools.map((p) => ({ brand: p.brand, budgetRm: RM(p.budget_sen), spentRm: RM(p.spent_sen), bountyRm: RM(p.bounty_sen),
      bountyBudgetRm: RM(p.bounty_budget_sen), bountySpentRm: RM(p.bounty_spent_sen), dailyMatchCapRm: RM(p.daily_match_cap_sen),
      matchRatio: Number(p.match_ratio), perGiftCapRm: RM(p.per_gift_cap_sen), simulated: p.simulated,
      platformFeePct: p.platform_fee_bp / 100, platformFeeRm: RM(fee(p)), sponsorInvoicedRm: RM(p.spent_sen + p.bounty_spent_sen + fee(p)) })),
    byPet: byPet.map((p) => ({ petId: p.pet_id, raisedRm: RM(p.raised), gifts: p.gifts })),
    adoptedPetIds: adopted.map((a) => a.id as string),
    extendedGoals: extended.map((p) => ({ petId: p.id as string, goalRm: RM(p.goal_sen) })),
    askExperiment: { holdoutShare: HOLDOUT_SHARE, thompson: askGroup('thompson'), holdout: askGroup('holdout') },
    calibrationLive: { pets: cal.n, predicted: cal.predicted === null ? null : Math.round(cal.predicted * 1000) / 1000,
      observed: cal.observed === null ? null : Math.round(cal.observed * 1000) / 1000, firstCheck: cal.first_due },
  })
})
