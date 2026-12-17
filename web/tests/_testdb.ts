// Imported first by every test that writes to Postgres: refuses to run against anything but a *_test database,
// so `npm test` can never touch the production ledger. The test env lives in .env.test.local (never committed).
const url = process.env.DATABASE_URL ?? ''
let db = ''
try { db = new URL(url).pathname.replace(/^\//, '') } catch { /* reported below */ }
if (!db.endsWith('_test')) {
  console.error(`Refusing to run database tests against "${db || 'no database'}": use a *_test database (.env.test.local).`)
  process.exit(1)
}
export const TEST_DB = db
