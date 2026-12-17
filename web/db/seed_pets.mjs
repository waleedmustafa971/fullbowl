// Sync the demo catalogue (public/demo/pets.json, built by tools/build_demo_pets.py) into the pets table.
// Pets in the file are upserted and listed; pets no longer in it are unlisted, so checkout and sponsorship
// rollovers can never land on a pet the site does not show. Refuses to unlist a pet that has paid donations or
// sponsorships: build_demo_pets.py must keep those (it reads them via db/export_protected.mjs).
// Usage: node --env-file=.env.local db/seed_pets.mjs
import { neon } from '@neondatabase/serverless'
import { readFileSync } from 'node:fs'

const sql = neon(process.env.DATABASE_URL)
const pets = JSON.parse(readFileSync(new URL('../public/demo/pets.json', import.meta.url), 'utf8'))
const ids = pets.map((p) => p.id)
const orphaned = await sql`SELECT DISTINCT pet_id FROM (
    SELECT pet_id FROM donations WHERE status NOT IN ('pending', 'expired') UNION ALL SELECT pet_id FROM sponsorships) r
  WHERE NOT (pet_id = ANY(${ids}))`
if (orphaned.length) {
  console.error('refusing to unlist pets with donations or sponsorships:', orphaned.map((r) => r.pet_id).join(', '))
  process.exit(1)
}
for (const p of pets) {
  await sql`INSERT INTO pets (id, name, long_stay, goal_sen, listed) VALUES (${p.id}, ${p.name}, ${p.longStay}, ${p.goalRm * 100}, true)
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, long_stay = EXCLUDED.long_stay, goal_sen = EXCLUDED.goal_sen, listed = true`
}
const unlisted = await sql`UPDATE pets SET listed = false WHERE listed AND NOT (id = ANY(${ids})) RETURNING id`
const [{ n }] = await sql`SELECT count(*)::int AS n FROM pets WHERE listed`
console.log(`seeded ${pets.length} pets; unlisted ${unlisted.length}; listed in table: ${n}`)
if (n !== pets.length) { console.error('listed count does not match the catalogue'); process.exit(1) }
