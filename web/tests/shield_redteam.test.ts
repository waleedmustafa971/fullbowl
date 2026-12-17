// Red team for the Abuse Shield (api/_lib/abuseShield.ts), without a database: request sequences that people and
// scripts produce on a mission landing page, run through both layers (landing-page rules, then the bot model).
// People must pass; scripts must be stopped, except the documented residual (a real headless browser on a few
// links), which only the daily caps and the 7-day hold limit. Writes artifacts/shield_redteam.json for the models page.
// Run: npx tsx tests/shield_redteam.test.ts
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { MAX_LINKS_PER_SESSION, shield, THRESHOLD } from '../api/_lib/abuseShield.js'
import type { Req } from '../api/_lib/sessionFeatures.js'

const T = 1_700_000_000
const R = (dt: number, kind: Req['kind'], path: string, method = 'GET', status = 200): Req => ({ ts: T + dt, method, path, status, kind })
/** What a browser fetches for one landing page; `lag` = seconds until the assets arrive (slow network). */
const page = (t: number, card: string, lag = 0.2) =>
  [R(t, 'html', `/v/${card}`), R(t + lag, 'css', `/v/${card}/s.css`), R(t + lag, 'js', `/v/${card}/a.js`), R(t + lag + 0.1, 'image', `/v/${card}/photo.jpg`)]
const beacon = (t: number) => R(t, 'api', '/api/visit', 'POST')
const html = (t: number, card: string) => R(t, 'html', `/v/${card}`)
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

type Who = 'person' | 'script'
interface Case { id: string; who: Who; what: string; reqs: Req[]; expect: 'ok' | 'blocked' | 'residual' }
const C = 'target' // the card whose bounty is claimed
const cases: Case[] = [
  { id: 'person', who: 'person', what: 'Opens the link, reads for 6 seconds', reqs: [...page(0, C), beacon(6)], expect: 'ok' },
  { id: 'person_slow_network', who: 'person', what: 'Slow mobile network: assets arrive 4 s after the page', reqs: [...page(0, C, 4), beacon(10)], expect: 'ok' },
  { id: 'person_background_tab', who: 'person', what: 'Opens the link in a background tab, looks 40 minutes later', reqs: [...page(0, C), beacon(2400)], expect: 'ok' },
  { id: 'person_reload', who: 'person', what: 'Reloads the page once', reqs: [...page(0, C), ...page(20, C), beacon(26)], expect: 'ok' },
  { id: 'person_three_links', who: 'person', what: `Opens ${MAX_LINKS_PER_SESSION} friends' links in 10 minutes`, reqs: [...page(0, 'a'), ...page(240, 'b'), ...page(600, C), beacon(606)], expect: 'ok' },
  { id: 'script_beacon_only', who: 'script', what: 'Posts the beacon without loading the page', reqs: [beacon(6)], expect: 'blocked' },
  { id: 'script_html_only', who: 'script', what: 'Fetches the page HTML (curl), waits, posts the beacon', reqs: [html(0, C), beacon(6)], expect: 'blocked' },
  { id: 'script_html_photo', who: 'script', what: 'Fetches the HTML and the photo only', reqs: [html(0, C), R(0.3, 'image', `/v/${C}/photo.jpg`), beacon(6)], expect: 'blocked' },
  { id: 'farm_fast', who: 'script', what: 'Opens 40 share links in 10 s, then completes one visit', reqs: [...range(40).map((i) => html(i * 0.25, `c${i}`)), ...page(11, C), beacon(17)], expect: 'blocked' },
  { id: 'farm_slow', who: 'script', what: 'Opens 40 share links 8 s apart, then completes one visit', reqs: [...range(40).map((i) => html(i * 8, `c${i}`)), ...page(330, C), beacon(336)], expect: 'blocked' },
  { id: 'farm_headless_many', who: 'script', what: 'Headless browser: loads 5 links fully, 7 s each', reqs: [...range(4).flatMap((i) => page(i * 7, `c${i}`)), ...page(28, C), beacon(34)], expect: 'blocked' },
  { id: 'headless_few', who: 'script', what: `Headless browser: loads ${MAX_LINKS_PER_SESSION} links fully, waits like a person`, reqs: [...page(0, 'a'), ...page(8, 'b'), ...page(16, C), beacon(22)], expect: 'residual' },
]

const rows = cases.map((c) => {
  const r = shield(c.reqs, C)
  const stopped = r.reason !== 'ok'
  if (c.expect === 'ok' || c.expect === 'residual') assert.equal(r.reason, 'ok', `${c.id}: expected to pass, got ${r.reason} (score ${r.score})`)
  else assert.ok(stopped, `${c.id}: expected to be stopped, passed with score ${r.score}`)
  return { id: c.id, who: c.who, what: c.what, model_score: r.score === null ? null : +r.score.toFixed(3), verdict: stopped ? 'stopped' : 'passed',
    layer: stopped ? (r.reason === 'model' ? 'model' : 'rule') : c.expect === 'residual' ? 'caps' : null, reason: r.reason }
})
const people = rows.filter((r) => r.who === 'person'), scripts = rows.filter((r) => r.who === 'script')
// What the model alone would do (no rules), to show where each layer earns its place.
const modelAlone = scripts.filter((r) => r.model_score !== null && r.model_score >= THRESHOLD).length
writeFileSync(new URL('../../artifacts/shield_redteam.json', import.meta.url), JSON.stringify({
  threshold: THRESHOLD, max_links_per_session: MAX_LINKS_PER_SESSION, rows,
  people_passed: people.filter((r) => r.verdict === 'passed').length, people: people.length,
  scripts_stopped: scripts.filter((r) => r.verdict === 'stopped').length, scripts: scripts.length,
  scripts_stopped_by_model_alone: modelAlone,
}, null, 1))
for (const r of rows) console.log(`${r.verdict.padEnd(7)} ${String(r.model_score ?? '–').padEnd(6)} ${(r.layer ?? '').padEnd(5)} ${r.reason.padEnd(12)} ${r.id}`)
console.log(`PASS shield red team: ${people.length}/${people.length} people passed; ${rows.filter((r) => r.who === 'script' && r.verdict === 'stopped').length}/${scripts.length} scripts stopped ` +
  `(model alone: ${modelAlone}); residual: headless browser on ≤${MAX_LINKS_PER_SESSION} links, limited by caps and the 7-day hold`)
