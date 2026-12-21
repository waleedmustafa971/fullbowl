// Shared server helpers for Vercel functions. Secrets are read from env and never sent to clients.
import { neon } from '@neondatabase/serverless'
import Stripe from 'stripe'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { checkBotId } from 'botid/server'

export const sql = neon(process.env.DATABASE_URL!)
/** Transaction-scoped advisory locks: they serialise the few writes whose limits must be exact under concurrency. */
export const LOCKS = { settle: 7301001, bounty: 7301002, payout: 7301003 }

let _stripe: Stripe | null = null
export function stripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY
  if (!key) throw new Error('STRIPE_SECRET_KEY missing')
  // Hard guard: the demo must never touch live money.
  if (!key.startsWith('sk_test_')) throw new Error('Refusing to run with a non-test Stripe key')
  return (_stripe ??= new Stripe(key))
}

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  })

export const bad = (msg: string, status = 400) => json({ error: msg }, status)

/** Wrap a handler so unexpected failures return a clean JSON 500 (details go to the server log only). */
export function safe(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req)
    } catch (e) {
      console.error(`[${new URL(req.url).pathname}]`, e)
      return bad('Something went wrong on our side. Please try again in a moment.', 500)
    }
  }
}

/** Public origin of this deployment, for Stripe redirect URLs. */
export function originOf(req: Request): string {
  const u = new URL(req.url)
  const host = req.headers.get('x-forwarded-host') ?? u.host
  const proto = req.headers.get('x-forwarded-proto') ?? u.protocol.replace(':', '')
  return `${proto}://${host}`
}

function salt(): string {
  const s = process.env.HASH_SALT
  if (s && s.length >= 16) return s
  // A default salt would be public in the repo and make visitor hashes guessable: local development only.
  if (process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview') throw new Error('HASH_SALT missing')
  return 'local-dev-only-salt'
}

/** The client's /24 (IPv4) or /64 (IPv6) network. Vercel sets x-forwarded-for to the real client IP. */
function clientNetwork(req: Request): string {
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  return ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip.split('.').slice(0, 3).join('.')
}

/** Salted, truncated hash of the client network (/24 or /64) + user agent. Raw IPs are never stored. */
export function visitorHash(req: Request): string {
  const ua = req.headers.get('user-agent') ?? ''
  return createHash('sha256').update(`${salt()}|${clientNetwork(req)}|${ua}`).digest('hex').slice(0, 24)
}

/** Salted hash of the network alone. Caps keyed on it cannot be reset by rotating the user-agent string. */
export function networkHash(req: Request): string {
  return createHash('sha256').update(`${salt()}|net|${clientNetwork(req)}`).digest('hex').slice(0, 24)
}

/** Vercel BotID (invisible browser challenge) verdict for this request. The browser side is initialised in
 *  src/botid.ts (SPA) and src/botidLanding.ts (mission landing page) for exactly the routes that call this.
 *  Off Vercel (local dev, tests) BotID reports a human unless FULLBOWL_BOTID_DEV forces a verdict. */
export async function isBot(req: Request): Promise<boolean> {
  const forced = process.env.FULLBOWL_BOTID_DEV
  const r = await checkBotId({
    advancedOptions: { headers: Object.fromEntries(req.headers) },
    // Ignored on Vercel (production builds always run the real check).
    developmentOptions: { bypass: forced === 'BAD-BOT' ? 'BAD-BOT' : 'HUMAN' },
  })
  return r.isBot && !r.isVerifiedBot
}

const OWNER_COOKIE = 'fb_owner'
/** The donor's owner key: a random value in an HttpOnly cookie (set by /api/checkout), stored only as a hash. */
export function ownerKey(req: Request): { key: string; isNew: boolean } {
  const m = (req.headers.get('cookie') ?? '').match(new RegExp(`(?:^|;\\s*)${OWNER_COOKIE}=([0-9a-f]{32})(?:;|$)`))
  return m ? { key: m[1], isNew: false } : { key: randomBytes(16).toString('hex'), isNew: true }
}
export const ownerHash = (key: string) => createHash('sha256').update(`${salt()}|owner|${key}`).digest('hex').slice(0, 32)
export function ownerCookie(key: string, req: Request): string {
  const secure = new URL(req.url).protocol === 'https:' || req.headers.get('x-forwarded-proto') === 'https'
  return `${OWNER_COOKIE}=${key}; Path=/api; HttpOnly; SameSite=Lax; Max-Age=31536000${secure ? '; Secure' : ''}`
}

/** Constant-time check of the shelter demo key (judges receive it privately). */
export function isShelter(req: Request): boolean {
  const want = process.env.SHELTER_DEMO_KEY ?? ''
  const got = req.headers.get('x-shelter-key') ?? ''
  if (want.length < 12 || got.length !== want.length) return false
  return timingSafeEqual(Buffer.from(got), Buffer.from(want))
}

export const PET_ID = /^[a-z0-9]{6,12}$/i
/** A mission visit counts only after its page was visible this long (client) and this long after serving (server). */
export const DWELL_MS = 5000
export const CARD_ID = /^[a-km-np-zA-HJ-NP-Z2-9]{10}$/ // share-link ids (api/share.ts)
export const RM = (sen: number) => Math.round(sen) / 100

export interface PetRow { id: string; name: string; long_stay: number; goal_sen: number; extensions: number; adopted_at: string | null; listed: boolean }
export async function getPet(id: string): Promise<PetRow | null> {
  if (!PET_ID.test(id)) return null
  const rows = await sql`SELECT id, name, long_stay, goal_sen, extensions, adopted_at, listed FROM pets WHERE id = ${id}`
  return (rows[0] as PetRow | undefined) ?? null
}

/** Next most overlooked pet for a rollover: not adopted, fewest active sponsors, then highest long-stay risk. */
export async function nextPet(excludeId: string): Promise<string | null> {
  const rows = await sql`SELECT p.id FROM pets p
    LEFT JOIN sponsorships s ON s.pet_id = p.id AND s.status = 'active'
    WHERE p.listed AND p.adopted_at IS NULL AND p.id <> ${excludeId}
    GROUP BY p.id, p.long_stay ORDER BY COUNT(s.subscription_id) ASC, p.long_stay DESC, p.id LIMIT 1`
  return (rows[0]?.id as string | undefined) ?? null
}

export type RequestKind = 'html' | 'image' | 'css' | 'js' | 'api' | 'other'
/** Append one row to the request log the Abuse Shield scores (api/_lib/abuseShield.ts). `path` is the public
 *  path the visitor requested (before rewrites). Never throws: logging must not break the response. */
export async function logRequest(req: Request, r: { path: string; status: number; kind: RequestKind; bytes: number }): Promise<void> {
  try {
    await sql`INSERT INTO request_log (session_hash, path, method, status, kind, bytes, has_referer)
      VALUES (${visitorHash(req)}, ${r.path.slice(0, 200)}, ${req.method.slice(0, 10)}, ${r.status}, ${r.kind}, ${r.bytes},
              ${!!req.headers.get('referer')})`
  } catch (e) {
    console.error('request log failed', e)
  }
}
