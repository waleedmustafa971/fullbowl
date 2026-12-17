// Write the ids of pets that have paid donations or sponsorships to ../data/demo_protected.json, so
// tools/build_demo_pets.py keeps them in the catalogue (their links, ledgers and sponsorships stay valid).
// Usage: node --env-file=.env.local db/export_protected.mjs
import { neon } from '@neondatabase/serverless'
import { writeFileSync } from 'node:fs'

const sql = neon(process.env.DATABASE_URL)
const rows = await sql`SELECT DISTINCT pet_id FROM (
    SELECT pet_id FROM donations WHERE status NOT IN ('pending', 'expired') UNION ALL SELECT pet_id FROM sponsorships) r ORDER BY 1`
const ids = rows.map((r) => r.pet_id)
writeFileSync(new URL('../../data/demo_protected.json', import.meta.url), JSON.stringify(ids))
console.log(`protected pets: ${ids.length}`)
