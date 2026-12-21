// GET /api/ask?pet=ID -> { arm, amounts }: the suggested amounts the donate box shows this visitor for this pet.
// New (visitor, pet) pairs get an arm by Thompson sampling and count one impression; repeat views get the same arm
// and count nothing, so reloads neither inflate impressions nor change the amounts on screen. 10% of new pairs are a
// uniform random holdout; each impression logs its policy and propensity (api/_lib/askBandit.ts).
import { ARMS, assignArm } from './_lib/askBandit.js'
import { bad, getPet, json, safe, sql, visitorHash } from './_lib/server.js'

export const GET = safe(async (req: Request) => {
  const pet = await getPet(new URL(req.url).searchParams.get('pet') ?? '')
  if (!pet || !pet.listed) return bad('unknown pet', 404)
  const vh = visitorHash(req)
  const [seen] = await sql`SELECT arm FROM ask_impressions WHERE visitor_hash = ${vh} AND pet_id = ${pet.id}`
  if (seen && ARMS[seen.arm]) return json({ arm: seen.arm, amounts: ARMS[seen.arm] })

  const rows = await sql`SELECT arm, impressions, conversions, revenue_sen FROM ask_arms`
  const { arm, policy, propensity } = assignArm(rows.map((r) => ({
    arm: r.arm, impressions: Number(r.impressions), conversions: Number(r.conversions), revenueRm: Number(r.revenue_sen) / 100,
  })))
  const ins = await sql`INSERT INTO ask_impressions (visitor_hash, pet_id, arm, policy, propensity)
    VALUES (${vh}, ${pet.id}, ${arm}, ${policy}, ${propensity}) ON CONFLICT DO NOTHING RETURNING arm`
  if (!ins.length) { // a concurrent request from the same visitor won: show what it recorded
    const [r] = await sql`SELECT arm FROM ask_impressions WHERE visitor_hash = ${vh} AND pet_id = ${pet.id}`
    return json({ arm: r.arm, amounts: ARMS[r.arm] })
  }
  await sql`INSERT INTO ask_arms (arm, impressions) VALUES (${arm}, 1)
    ON CONFLICT (arm) DO UPDATE SET impressions = ask_arms.impressions + 1`
  return json({ arm, amounts: ARMS[arm] })
})
