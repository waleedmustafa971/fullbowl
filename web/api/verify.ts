// GET /api/verify?session_id=...: ask Stripe (server-side) whether the session is paid, settle the ledger
// exactly once, and return the receipt. The Stripe webhook does the same, so closing the tab loses nothing.
import { bad, json, RM, safe, sql, stripe } from './_lib/server.js'
import { ensureDonationRow, settlePaid } from './_lib/settle.js'

export const GET = safe(async (req: Request) => {
  const id = new URL(req.url).searchParams.get('session_id') ?? ''
  if (!/^cs_test_[A-Za-z0-9]{10,200}$/.test(id)) return bad('invalid session id')

  let s
  try {
    s = await stripe().checkout.sessions.retrieve(id)
  } catch {
    return bad('unknown checkout session', 404)
  }
  if (s.payment_status !== 'paid') return json({ status: s.payment_status })

  await ensureDonationRow({ id: s.id, metadata: s.metadata })
  await settlePaid(s.id, typeof s.subscription === 'string' ? s.subscription : s.subscription?.id ?? null)

  const [row] = await sql`SELECT d.pet_id, d.mode, d.amount_sen, d.tip_sen, d.match_sen, d.status, p.name
    FROM donations d LEFT JOIN pets p ON p.id = d.pet_id WHERE d.stripe_session = ${id}`
  if (!row) return bad('unknown checkout session', 404)
  return json({
    status: row.status, petId: row.pet_id, petName: row.name, mode: row.mode,
    amountRm: RM(row.amount_sen), tipRm: RM(row.tip_sen), matchRm: RM(row.match_sen),
  })
})
