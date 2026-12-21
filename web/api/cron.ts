// GET /api/cron: daily maintenance, run by Vercel Cron (vercel.json), which sends `Authorization: Bearer
// $CRON_SECRET`. Anything else gets 401.
//   1. Stripe Checkout sessions expire after 24 h: mark abandoned pending gifts 'expired'.
//   2. Retention: request_log rows (pseudonymous network+browser hashes for the Abuse Shield) older than 14 days
//      are deleted; mission visits that never reported back (no verdict) after 30 days are deleted.
//   3. Pool health: remaining match and bounty budgets are logged, and flagged when under 10 %.
//   4. Goal extensions: a pet still listed and not adopted 100 days after listing gets 30 more days of food added
//      to its care goal, and again at 130, 160, ... days (one step per run, so a missed day catches up the next).
import { timingSafeEqual } from 'node:crypto'
import { bad, json, safe, sql } from './_lib/server.js'

export const RETENTION = { requestLogDays: 14, pendingVisitDays: 30, pendingGiftHours: 25 }
// Must match goal_extension in public/models/care_costs.json (checked by tests/maintenance.test.ts).
export const GOAL_EXTENSION = { afterDays: 100, days: 30 }

function authorized(req: Request): boolean {
  const want = process.env.CRON_SECRET ?? ''
  const got = req.headers.get('authorization') ?? ''
  const expect = `Bearer ${want}`
  return want.length >= 16 && got.length === expect.length && timingSafeEqual(Buffer.from(got), Buffer.from(expect))
}

export async function maintain() {
  const expired = await sql`UPDATE donations SET status = 'expired'
    WHERE status = 'pending' AND created_at < now() - make_interval(hours => ${RETENTION.pendingGiftHours}) RETURNING id`
  const logs = await sql`DELETE FROM request_log WHERE ts < now() - make_interval(days => ${RETENTION.requestLogDays}) RETURNING id`
  const visits = await sql`DELETE FROM visits WHERE verdict = 'pending'
    AND created_at < now() - make_interval(days => ${RETENTION.pendingVisitDays}) RETURNING id`
  const pools = await sql`SELECT id, brand, budget_sen - spent_sen AS match_left, bounty_budget_sen - bounty_spent_sen AS bounty_left,
      (spent_sen > 0.9 * budget_sen) AS match_low, (bounty_spent_sen > 0.9 * bounty_budget_sen) AS bounty_low
    FROM match_pools WHERE active ORDER BY id`
  for (const p of pools) if (p.match_low || p.bounty_low) console.warn('[pool low]', p)
  const extended = await sql`UPDATE pets SET goal_sen = goal_sen + extend_sen, extensions = extensions + 1
    WHERE listed AND adopted_at IS NULL AND extend_sen > 0
      AND listed_at <= now() - make_interval(days => ${GOAL_EXTENSION.afterDays} + ${GOAL_EXTENSION.days} * extensions)
    RETURNING id`
  return { expiredGifts: expired.length, deletedRequestLogs: logs.length, deletedPendingVisits: visits.length,
    extendedGoals: extended.length, pools }
}

export const GET = safe(async (req: Request) => {
  if (!authorized(req)) return bad('unauthorized', 401)
  return json(await maintain())
})
