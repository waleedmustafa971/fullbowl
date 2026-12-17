// POST /api/stripe-webhook: Stripe -> FullBowl events (signature-verified, each event processed once).
//  checkout.session.completed / async_payment_succeeded -> settle the gift (even if the donor closed the tab)
//  invoice.paid (subscription_cycle)                    -> book the month for the pet the sponsorship follows
//  customer.subscription.deleted                        -> mark the sponsorship cancelled
import type Stripe from 'stripe'
import { bad, json, safe, sql, stripe } from './_lib/server.js'
import { cancelSponsorship, ensureDonationRow, recordRenewal, settlePaid } from './_lib/settle.js'

const subId = (s: string | { id: string } | null | undefined) => (typeof s === 'string' ? s : s?.id ?? null)

export const POST = safe(async (req: Request) => {
  const secret = process.env.STRIPE_WEBHOOK_SECRET
  if (!secret) return bad('webhook not configured', 503)
  const raw = await req.text()
  let event: Stripe.Event
  try {
    event = await stripe().webhooks.constructEventAsync(raw, req.headers.get('stripe-signature') ?? '', secret)
  } catch {
    return bad('invalid signature', 400)
  }
  if (event.livemode) return bad('live events are not accepted by this demo', 400)

  // Claim the event; a retry of an already-processed event is acknowledged without side effects.
  const claimed = await sql`INSERT INTO stripe_events (id, type) VALUES (${event.id}, ${event.type})
    ON CONFLICT (id) DO NOTHING RETURNING id`
  if (!claimed.length) return json({ received: true, duplicate: true })

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded': {
        const s = event.data.object as Stripe.Checkout.Session
        if (s.payment_status === 'paid') {
          await ensureDonationRow({ id: s.id, metadata: s.metadata })
          await settlePaid(s.id, subId(s.subscription))
        }
        break
      }
      case 'invoice.paid': {
        const inv = event.data.object as Stripe.Invoice & { subscription?: string | { id: string } | null }
        const sub = subId(inv.subscription ?? inv.parent?.subscription_details?.subscription)
        if (inv.billing_reason === 'subscription_cycle' && sub) await recordRenewal(inv.id!, sub)
        break
      }
      case 'customer.subscription.deleted':
        await cancelSponsorship((event.data.object as Stripe.Subscription).id)
        break
    }
  } catch (e) {
    // Release the claim so Stripe's retry can process the event again.
    await sql`DELETE FROM stripe_events WHERE id = ${event.id}`
    throw e
  }
  return json({ received: true })
})
