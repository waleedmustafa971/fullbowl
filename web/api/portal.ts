// POST /api/portal {sessionId}: open Stripe's customer portal (cancel a sponsorship, change card, invoices)
// for the customer of a completed sponsorship checkout. Only from the browser that made the checkout (owner
// cookie set by /api/checkout): the session id alone, e.g. from a shared thank-you link, is not enough.
import { bad, json, originOf, ownerHash, ownerKey, safe, sql, stripe } from './_lib/server.js'

let configId: string | null = null
async function portalConfig(): Promise<string> {
  if (configId) return configId
  const s = stripe()
  const existing = await s.billingPortal.configurations.list({ is_default: true, limit: 1 })
  if (existing.data[0]?.features.subscription_cancel.enabled) return (configId = existing.data[0].id)
  const c = await s.billingPortal.configurations.create({
    business_profile: { headline: 'FullBowl: manage your monthly bowl sponsorship (Stripe test mode)' },
    features: {
      subscription_cancel: { enabled: true, mode: 'immediately' },
      payment_method_update: { enabled: true },
      invoice_history: { enabled: true },
    },
  })
  return (configId = c.id)
}

export const POST = safe(async (req: Request) => {
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return bad('invalid JSON') }
  const id = String(body.sessionId ?? '')
  if (!/^cs_test_[A-Za-z0-9]{10,200}$/.test(id)) return bad('invalid session id')
  const owner = ownerKey(req)
  const [row] = await sql`SELECT owner_hash FROM donations WHERE stripe_session = ${id}`
  if (!row) return bad('unknown checkout session', 404)
  if (owner.isNew || !row.owner_hash || row.owner_hash !== ownerHash(owner.key))
    return bad('For your security, a sponsorship can only be managed from the browser that started it.', 403)
  let customer: string | null = null
  try {
    const s = await stripe().checkout.sessions.retrieve(id)
    if (s.mode !== 'subscription' || s.payment_status !== 'paid') return bad('not a sponsorship checkout', 400)
    customer = typeof s.customer === 'string' ? s.customer : s.customer?.id ?? null
  } catch {
    return bad('unknown checkout session', 404)
  }
  if (!customer) return bad('no customer on this session', 400)
  const portal = await stripe().billingPortal.sessions.create({
    customer, configuration: await portalConfig(), return_url: `${originOf(req)}/thanks?session_id=${id}`,
  })
  return json({ url: portal.url })
})
