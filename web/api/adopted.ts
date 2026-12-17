// POST /api/adopted {petId}: shelter action (requires the shelter demo key). Marks the pet adopted and rolls
// every active monthly sponsorship over to the next most overlooked pet.
import { bad, getPet, isShelter, json, safe } from './_lib/server.js'
import { markAdopted } from './_lib/settle.js'

export const POST = safe(async (req: Request) => {
  if (!isShelter(req)) return bad('shelter key required', 401)
  let body: Record<string, unknown>
  try { body = await req.json() } catch { return bad('invalid JSON') }
  const pet = await getPet(String(body.petId ?? ''))
  if (!pet) return bad('unknown pet', 404)
  const r = await markAdopted(pet.id)
  return json({ petId: pet.id, name: pet.name, ...r })
})
