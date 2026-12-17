// Read-only snapshot of ledger state (pool spend, bandit arms, row counts). Used to prove a test run left a
// database untouched, and to monitor the demo pool. Usage: node --env-file=.env.local scripts/db-snapshot.mjs
import { neon } from '@neondatabase/serverless'
const sql = neon(process.env.DATABASE_URL)
const [r] = await sql`SELECT current_database() AS db,
  (SELECT json_agg(json_build_object('id', id, 'budget', budget_sen, 'spent', spent_sen) ORDER BY id) FROM match_pools) AS pools,
  (SELECT json_agg(json_build_object('arm', arm, 'imp', impressions, 'conv', conversions, 'rev', revenue_sen) ORDER BY arm) FROM ask_arms) AS arms,
  (SELECT count(*)::int FROM pets) AS pets, (SELECT count(*)::int FROM donations) AS donations,
  (SELECT count(*)::int FROM visits) AS visits, (SELECT count(*)::int FROM share_cards) AS cards,
  (SELECT count(*)::int FROM sponsorships) AS sponsorships`
console.log(JSON.stringify(r))
