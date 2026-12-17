// Apply db/schema.sql to the Neon database in DATABASE_URL (from .env.local via `node --env-file`).
// Usage: node --env-file=.env.local db/migrate.mjs
import { neon } from '@neondatabase/serverless'
import { readFileSync } from 'node:fs'

const url = process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL missing (run with --env-file=.env.local)')
const sql = neon(url)
// Split into statements at a ';' that ends a line, except inside $$ ... $$ blocks (DO / function bodies).
const ddl = []
let cur = [], inDollar = false
for (const line of readFileSync(new URL('./schema.sql', import.meta.url), 'utf8').split(/\r?\n/)) {
  if (/^\s*--/.test(line)) continue
  cur.push(line)
  if ((line.match(/\$\$/g) ?? []).length % 2) inDollar = !inDollar
  if (!inDollar && /;\s*$/.test(line)) { ddl.push(cur.join('\n').trim()); cur = [] }
}
if (cur.join('').trim()) ddl.push(cur.join('\n').trim())
for (const stmt of ddl) await sql.query(stmt)
const tables = await sql`SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY 1`
console.log('tables:', tables.map((t) => t.table_name).join(', '))
const pools = await sql`SELECT id, brand, budget_sen, spent_sen FROM match_pools`
console.log('pools:', pools)
