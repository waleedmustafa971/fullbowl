// Sync the demo catalogue (public/demo/pets.json, built by tools/build_demo_pets.py) into the pets table.
// Pets in the file are upserted and listed; pets no longer in it are unlisted, so checkout and sponsorship
// rollovers can never land on a pet the site does not show. Refuses to unlist a pet that has paid donations or
// sponsorships: build_demo_pets.py must keep those (it reads them via db/export_protected.mjs).
// Rescuers (public/demo/rescuers.json, pseudonymous) are upserted first. A new demo rescuer starts verified, with
// verification marked simulated (demo = true); a later status change by staff is kept on re-seed.
// Usage: node --env-file=.env.local db/seed_pets.mjs
import { neon } from '@neondatabase/serverless'
import { readFileSync } from 'node:fs'

const sql = neon(process.env.DATABASE_URL)
const pets = JSON.parse(readFileSync(new URL('../public/demo/pets.json', import.meta.url), 'utf8'))
const rescuers = JSON.parse(readFileSync(new URL('../public/demo/rescuers.json', import.meta.url), 'utf8'))
const CHECKS = JSON.stringify({ account: true, identity: true, bank: true, reporting: true })
for (const r of rescuers) {
  await sql`INSERT INTO rescuers (id, name, kind, state, status, checks, demo, verified_at)
    VALUES (${r.id}, ${r.name}, ${r.kind}, ${r.state}, 'verified', ${CHECKS}::jsonb, true, now())
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, kind = EXCLUDED.kind, state = EXCLUDED.state`
}
const noExt = pets.filter((p) => !(p.extendRm > 0))
if (noExt.length) { console.error('pets without extendRm (rebuild with tools/build_demo_pets.py):', noExt.map((p) => p.id).join(', ')); process.exit(1) }
const missing = pets.filter((p) => !rescuers.some((r) => r.id === p.rescuer))
if (missing.length) { console.error('pets without a rescuer in rescuers.json:', missing.map((p) => p.id).join(', ')); process.exit(1) }
const ids = pets.map((p) => p.id)
const orphaned = await sql`SELECT DISTINCT pet_id FROM (
    SELECT pet_id FROM donations WHERE status NOT IN ('pending', 'expired') UNION ALL SELECT pet_id FROM sponsorships) r
  WHERE NOT (pet_id = ANY(${ids}))`
if (orphaned.length) {
  console.error('refusing to unlist pets with donations or sponsorships:', orphaned.map((r) => r.pet_id).join(', '))
  process.exit(1)
}
for (const p of pets) {
  // goal_sen keeps any extensions already granted (api/cron.ts); listed_at and listed_long_stay are set on first insert only
  await sql`INSERT INTO pets (id, name, long_stay, listed_long_stay, goal_sen, extend_sen, listed, rescuer_id)
    VALUES (${p.id}, ${p.name}, ${p.longStay}, ${p.longStay}, ${p.goalRm * 100}, ${p.extendRm * 100}, true, ${p.rescuer})
    ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, long_stay = EXCLUDED.long_stay,
      goal_sen = EXCLUDED.goal_sen + pets.extensions * EXCLUDED.extend_sen, extend_sen = EXCLUDED.extend_sen,
      listed = true, rescuer_id = EXCLUDED.rescuer_id`
}
const unlisted = await sql`UPDATE pets SET listed = false WHERE listed AND NOT (id = ANY(${ids})) RETURNING id`
const [{ n }] = await sql`SELECT count(*)::int AS n FROM pets WHERE listed`
console.log(`seeded ${rescuers.length} rescuers, ${pets.length} pets; unlisted ${unlisted.length}; listed in table: ${n}`)
if (n !== pets.length) { console.error('listed count does not match the catalogue'); process.exit(1) }
