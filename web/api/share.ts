// POST /api/share {petId}: create a personal share link (/v/<id>) for a listed pet. Every verified human
// visit to that link unlocks the sponsor pool's per-visit bounty for the pet (see api/v.ts).
import { randomBytes } from 'node:crypto'
import { bad, CARD_ID, getPet, json, originOf, RM, safe, sql, visitorHash } from './_lib/server.js'

const ALPHABET = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 56 symbols, no look-alikes

/** 10 uniformly random symbols (rejection sampling, so no modulo bias): ~58 bits. Matches CARD_ID. */
function newId(): string {
  let id = ''
  while (id.length < 10) {
    for (const b of randomBytes(16)) {
      if (b < 224 && id.length < 10) id += ALPHABET[b % 56] // 224 = 4 * 56
    }
  }
  return id
}

export const POST = safe(async (req: Request) => {
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return bad('invalid JSON') }
  const pet = await getPet(String(body.petId ?? ''))
  if (!pet || !pet.listed) return bad('unknown pet', 404)
  if (pet.adopted_at) return bad(`${pet.name} has been adopted, so there is nothing left to share. Thank you!`, 409)

  const sharer = visitorHash(req)
  // One link per sharer and pet: sharing again returns the same link, so visits are never split.
  const [existing] = await sql`SELECT id FROM share_cards WHERE pet_id = ${pet.id} AND sharer_hash = ${sharer}`
  if (existing) return json({ id: existing.id, url: `${originOf(req)}/v/${existing.id}`, petName: pet.name })

  const [{ n }] = await sql`SELECT count(*)::int AS n FROM share_cards
    WHERE sharer_hash = ${sharer} AND created_at > now() - interval '1 hour'`
  if (n >= 20) return bad('too many share links in the last hour, please wait', 429)

  const id = newId()
  await sql`INSERT INTO share_cards (id, pet_id, sharer_hash) VALUES (${id}, ${pet.id}, ${sharer})`
  return json({ id, url: `${originOf(req)}/v/${id}`, petName: pet.name })
})

// GET /api/share?id=<card>: how a share link is doing (aggregate counts only).
export const GET = safe(async (req: Request) => {
  const id = new URL(req.url).searchParams.get('id') ?? ''
  if (!CARD_ID.test(id)) return bad('unknown link', 404)
  const [c] = await sql`SELECT c.id, c.pet_id, p.name,
      COUNT(v.id) FILTER (WHERE v.verdict = 'credited')::int AS credited,
      COUNT(v.id) FILTER (WHERE v.verdict = 'bot')::int AS blocked,
      COUNT(v.id) FILTER (WHERE v.verdict = 'pending')::int AS unverified,
      COUNT(v.id) FILTER (WHERE v.verdict IN ('cap', 'self', 'duplicate'))::int AS other,
      COALESCE(SUM(v.credited_sen), 0)::int AS sen
    FROM share_cards c JOIN pets p ON p.id = c.pet_id LEFT JOIN visits v ON v.card_id = c.id
    WHERE c.id = ${id} GROUP BY c.id, c.pet_id, p.name`
  if (!c) return bad('unknown link', 404)
  return json({ id: c.id, petId: c.pet_id, petName: c.name, url: `${originOf(req)}/v/${c.id}`,
    credited: c.credited, blocked: c.blocked, unverified: c.unverified, other: c.other, unlockedRm: RM(c.sen) })
})
