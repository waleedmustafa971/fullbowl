// Cost inputs per serverless call, measured by running the real handlers against the test database:
//   cpu_ms   process CPU time (user + system) while the handler runs: what Vercel bills as Active CPU, which stops
//            while a function waits on the database or Stripe. Mean, not median: Windows reports CPU time in ~15.6 ms
//            ticks, so single samples are 0 or 15.6; the mean over many runs is unbiased
//   wall_ms  elapsed time: an upper bound for billed provisioned memory (from this machine; on Vercel the database
//            is in the same AWS region, so real waits are shorter)
//   bytes    response body size (uncompressed: an upper bound)
// wall_ms and bytes: median of N runs after 3 warm-up runs. Checkout creates real Stripe TEST-mode sessions (they expire unused).
// Output: ../artifacts/function_costs.json. Usage: npx tsx --env-file=.env.test.local scripts/measure_functions.ts
import '../tests/_testdb.js'
import { writeFileSync } from 'node:fs'
import { sql } from '../api/_lib/server.js'

const { GET: ledger } = await import('../api/ledger.js')
const { GET: ask } = await import('../api/ask.js')
const { POST: share } = await import('../api/share.js')
const { GET: landing } = await import('../api/v.js')
const { POST: beacon } = await import('../api/visit.js')
const { POST: checkout } = await import('../api/checkout.js')
const { GET: verify } = await import('../api/verify.js')
const { GET: rescuersGet } = await import('../api/rescuers.js')
const { maintain } = await import('../api/cron.js')
const { settlePaid } = await import('../api/_lib/settle.js')

const [{ id: PET }] = await sql`SELECT id FROM pets WHERE listed AND adopted_at IS NULL ORDER BY long_stay DESC LIMIT 1`
let n = 0
const who = () => { n++; return { 'x-forwarded-for': `10.${200 + ((n >> 8) & 31)}.${n & 255}.9`, 'user-agent': `measure ${n}`, referer: 'http://localhost/' } }
const req = (path: string, init: RequestInit = {}, h = who()) => new Request(`http://localhost${path}`,
  { ...init, headers: { 'content-type': 'application/json', ...h, ...(init.headers ?? {}) } })
const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s[Math.floor(s.length / 2)] }

async function measure(name: string, runs: number, call: () => Promise<Response | unknown>) {
  const cpu: number[] = [], wall: number[] = [], bytes: number[] = []
  for (let i = 0; i < runs + 3; i++) {
    const c0 = process.cpuUsage(), t0 = performance.now()
    const r = await call()
    const b = r instanceof Response ? (await r.arrayBuffer()).byteLength : 0
    const c = process.cpuUsage(c0)
    if (i < 3) continue
    cpu.push((c.user + c.system) / 1000); wall.push(performance.now() - t0); bytes.push(b)
  }
  const row = { cpu_ms: +(cpu.reduce((a, b) => a + b, 0) / cpu.length).toFixed(2), wall_ms: +median(wall).toFixed(1), bytes: median(bytes), runs }
  console.log(name.padEnd(22), row)
  return [name, row] as const
}

const sessions: string[] = []
const cards: string[] = []
try {
  const rows = [
    await measure('ledger', 60, () => ledger(req('/api/ledger'))),
    await measure('ledger_pet', 60, () => ledger(req(`/api/ledger?pet=${PET}`))),
    await measure('ask', 60, () => ask(req(`/api/ask?pet=${PET}`))),
    await measure('share', 15, async () => {
      const r = await share(req('/api/share', { method: 'POST', body: JSON.stringify({ petId: PET }) }))
      cards.push((await r.clone().json()).id); return r
    }),
    await measure('landing_html', 40, () => landing(req(`/api/v?id=${cards[0]}`))),
    await measure('landing_asset', 60, () => landing(req(`/api/v?id=${cards[0]}&a=css`))),
    await measure('landing_photo', 60, () => landing(req(`/api/v?id=${cards[0]}&a=img`))),
    await measure('visit_beacon', 40, async () => {
      const h = who()
      const html = await (await landing(req(`/api/v?id=${cards[0]}`, {}, h))).text()
      const t = html.match(/data-t="([0-9a-f]{32})"/)![1]
      return beacon(req('/api/visit', { method: 'POST', body: JSON.stringify({ t }) }, h))
    }),
    await measure('checkout', 10, async () => {
      const r = await checkout(req('/api/checkout', { method: 'POST', body: JSON.stringify({ petId: PET, amountRm: 20, tipPct: 10, mode: 'once' }) }))
      const id = String((await r.clone().json()).url ?? '').match(/cs_test_[A-Za-z0-9]+/)?.[0]
      if (!id) throw new Error('checkout did not return a Stripe session'); sessions.push(id); return r
    }),
    await measure('verify', 10, async () => {
      const r = await verify(req(`/api/verify?session_id=${sessions[0]}`))
      if (r.status !== 200) throw new Error(`verify ${r.status}`); return r
    }),
    await measure('settle', 40, async () => {
      const s = `cs_test_measure_${Date.now()}_${Math.random().toString(36).slice(2)}`
      sessions.push(s)
      await sql`INSERT INTO donations (pet_id, mode, amount_sen, stripe_session) VALUES (${PET}, 'once', 2000, ${s})`
      return settlePaid(s)
    }),
    await measure('payouts', 30, () => rescuersGet(req('/api/rescuers?view=payouts'))),
    await measure('cron', 15, () => maintain()),
  ]
  writeFileSync(new URL('../../artifacts/function_costs.json', import.meta.url), JSON.stringify({
    measured: new Date().toISOString().slice(0, 10),
    method: 'median of N runs after 3 warm-up runs; real handlers; Neon test database in us-east-1, called from Malaysia (wall time is an upper bound)',
    note: 'settle excludes the Stripe API call the webhook makes to fetch the session; the checkout row includes a Stripe call',
    calls: Object.fromEntries(rows),
  }, null, 1))
} finally {
  if (cards.length) {
    await sql`DELETE FROM visits WHERE card_id = ANY(${cards})`
    await sql`DELETE FROM share_cards WHERE id = ANY(${cards})`
  }
  await sql`DELETE FROM donations WHERE stripe_session = ANY(${sessions})`
}
