// POST /api/checkout: create a Stripe Checkout session (TEST MODE) and a pending ledger row.
// Pet existence, name and status come from the server catalogue (pets table), never from the browser.
import { bad, getPet, isBot, json, networkHash, nextPet, originOf, ownerCookie, ownerHash, ownerKey, safe, sql, stripe, visitorHash } from './_lib/server.js'

const AMOUNTS_RM = { min: 5, max: 1000 }
const TIP_PCTS = new Set([0, 5, 10, 15])

const STUDIO_RM = { min: 2, max: 100 } // Pawtrait Studio: pay what you want (Stripe's MYR minimum is RM 2)

import { CHECKOUT_LIMITS } from '../src/lib/limits.js'
export { CHECKOUT_LIMITS }

/** Checkout sessions per visitor (network + browser) and per network (user-agent rotation does not reset it)
 *  per 10 minutes, and Vercel BotID. Returns an error response, or null if allowed. */
async function rateLimited(req: Request): Promise<Response | null> {
  if (await isBot(req)) return bad('We could not verify this browser. Please reload the page and try again.', 403)
  const vh = visitorHash(req), nh = `net:${networkHash(req)}`
  const [{ n, nn }] = await sql`SELECT count(*) FILTER (WHERE session_hash = ${vh})::int AS n,
      count(*) FILTER (WHERE session_hash = ${nh})::int AS nn FROM request_log
    WHERE session_hash IN (${vh}, ${nh}) AND path = '/api/checkout' AND ts > now() - interval '10 minutes'`
  const limited = n >= CHECKOUT_LIMITS.visitorPer10Min || nn >= CHECKOUT_LIMITS.networkPer10Min
  await sql`INSERT INTO request_log (session_hash, path, method, status, kind)
    VALUES (${vh}, '/api/checkout', 'POST', ${limited ? 429 : 200}, 'api'), (${nh}, '/api/checkout', 'POST', ${limited ? 429 : 200}, 'api')`
  return limited ? bad('too many checkout attempts, please wait a few minutes', 429) : null
}

/** Ledger tags for a new checkout: the donor's network (match caps) and owner key (sponsorship management). */
function donorTags(req: Request) {
  const owner = ownerKey(req)
  return { network: networkHash(req), owner: ownerHash(owner.key), cookie: owner.isNew ? ownerCookie(owner.key, req) : null }
}
const withCookie = (res: Response, cookie: string | null) => { if (cookie) res.headers.append('set-cookie', cookie); return res }

/** Pawtrait Studio unlock: half to the featured (most overlooked) pet, half to PetFinder.my. Opened in a new
 *  tab so the photos the user is editing (kept only in memory, never uploaded) survive the payment. */
async function studioCheckout(req: Request, body: Record<string, unknown>): Promise<Response> {
  const amountRm = Number(body.amountRm)
  if (!Number.isInteger(amountRm) || amountRm < STUDIO_RM.min || amountRm > STUDIO_RM.max)
    return bad(`amount must be a whole number of ringgit between ${STUDIO_RM.min} and ${STUDIO_RM.max}`)
  const limited = await rateLimited(req)
  if (limited) return limited
  const petId = await nextPet('')
  const pet = petId ? await getPet(petId) : null
  if (!pet) return bad('no featured pet available', 503)
  const amountSen = amountRm * 100
  const petSen = Math.floor(amountSen / 2), platformSen = amountSen - petSen
  const metadata = { petId: pet.id, mode: 'studio', amountSen: String(petSen), tipSen: String(platformSen), arm: '' }
  const session = await stripe().checkout.sessions.create({
    mode: 'payment',
    line_items: [{
      quantity: 1,
      price_data: {
        currency: 'myr', unit_amount: amountSen,
        product_data: { name: `Pawtrait Studio card unlock: half to ${pet.name}, half to PetFinder.my` },
      },
    }],
    success_url: `${originOf(req)}/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${originOf(req)}/thanks?cancelled=studio`,
    metadata,
    adaptive_pricing: { enabled: false }, // always charge in ringgit (no automatic local-currency conversion)
  })
  const tags = donorTags(req)
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, network_hash, owner_hash)
    VALUES (${pet.id}, 'studio', ${petSen}, ${platformSen}, ${session.id}, ${tags.network}, ${tags.owner})`
  return withCookie(json({ url: session.url, sessionId: session.id, petName: pet.name }), tags.cookie)
}

export const POST = safe(async (req: Request) => {
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return bad('invalid JSON') }
  if (body.kind === 'studio') return studioCheckout(req, body)
  const amountRm = Number(body.amountRm)
  const mode = body.mode === 'monthly' ? 'monthly' : 'once'
  const tipPct = Number(body.tipPct ?? 0)

  const pet = await getPet(String(body.petId ?? ''))
  if (!pet || !pet.listed) return bad('unknown pet', 404)
  if (pet.adopted_at) return bad(`${pet.name} has been adopted. Thank you! Please choose another pet.`, 409)
  if (!Number.isInteger(amountRm) || amountRm < AMOUNTS_RM.min || amountRm > AMOUNTS_RM.max)
    return bad(`amount must be a whole number of ringgit between ${AMOUNTS_RM.min} and ${AMOUNTS_RM.max}`)
  if (!TIP_PCTS.has(tipPct)) return bad('invalid tip')

  const limited = await rateLimited(req)
  if (limited) return limited
  // The suggested-amount arm is the one the server showed this visitor for this pet (api/ask.ts), never a
  // value from the browser, so the bandit's statistics cannot be poisoned by forged requests.
  const [shown] = await sql`SELECT arm, policy FROM ask_impressions WHERE visitor_hash = ${visitorHash(req)} AND pet_id = ${pet.id}`
  const arm: string | null = shown ? shown.arm : null
  const askPolicy: string | null = shown ? shown.policy : null

  const amountSen = amountRm * 100
  const tipSen = Math.round((amountSen * tipPct) / 100)
  const recurring = mode === 'monthly' ? { recurring: { interval: 'month' as const } } : {}
  const origin = originOf(req)

  const lineItems = [{
    quantity: 1,
    price_data: {
      currency: 'myr', unit_amount: amountSen, ...recurring,
      product_data: { name: `${mode === 'monthly' ? 'Monthly bowl sponsorship' : 'Fill a bowl'} for ${pet.name}` },
    },
  }]
  if (tipSen > 0) lineItems.push({
    quantity: 1,
    price_data: {
      currency: 'myr', unit_amount: tipSen, ...recurring,
      product_data: { name: `Optional ${tipPct}% tip that keeps PetFinder.my running` },
    },
  })

  // Everything needed to rebuild the ledger row lives on the session too (see stripe-webhook.ts).
  const metadata = { petId: pet.id, mode, amountSen: String(amountSen), tipSen: String(tipSen), arm: arm ?? '', askPolicy: askPolicy ?? '' }
  const session = await stripe().checkout.sessions.create({
    mode: mode === 'monthly' ? 'subscription' : 'payment',
    line_items: lineItems,
    success_url: `${origin}/thanks?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/pet/${pet.id}?cancelled=1`,
    metadata,
    ...(mode === 'monthly' ? { subscription_data: { metadata } } : {}),
    adaptive_pricing: { enabled: false }, // always charge in ringgit (no automatic local-currency conversion)
  })

  const tags = donorTags(req)
  await sql`INSERT INTO donations (pet_id, mode, amount_sen, tip_sen, stripe_session, ask_arm, ask_policy, network_hash, owner_hash)
    VALUES (${pet.id}, ${mode}, ${amountSen}, ${tipSen}, ${session.id}, ${arm}, ${askPolicy}, ${tags.network}, ${tags.owner})`
  return withCookie(json({ url: session.url }), tags.cookie)
})
