// Page and model latency on an emulated low-end phone, against the production build. Writes artifacts/mobile_latency.json.
// Usage (from web/): npx vite build && npx vite preview --port 4173 --strictPort   then   node scripts/measure_mobile.mjs [BASE]
// CPU is slowed with Chrome's own throttling (4× is Lighthouse's mobile setting; 6× a very slow phone). The network is
// NOT throttled here (vite preview serves uncompressed files): download time is computed from the measured compressed
// bytes in artifacts/page_bytes.json at the stated link speeds, and reported separately.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { launch } from './_cdp.mjs'

const BASE = (process.argv[2] ?? 'http://localhost:4173').replace(/\/$/, '')
const PROFILES = [
  { name: 'desktop', cpu: 1, width: 1440, height: 900, scale: 1 },
  { name: 'phone_4x_cpu', cpu: 4, width: 390, height: 844, scale: 2 },
  { name: 'phone_6x_cpu', cpu: 6, width: 390, height: 844, scale: 2 },
]
const NETWORKS = { slow_4g: { mbps: 1.6, rtt_ms: 150 }, typical_4g: { mbps: 10, rtt_ms: 60 } } // Lighthouse mobile; a common 4G link
const pets = JSON.parse(readFileSync('public/demo/pets.json', 'utf8'))
const photos = (Array.isArray(pets) ? pets : pets.pets).slice(0, 4).map((p) => resolve('public', p.photo.replace(/^\//, '')))
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2 }
const lcp = `new Promise((r) => new PerformanceObserver((l) => { const e = l.getEntries(); r(Math.round(e[e.length - 1].startTime)) })
  .observe({ type: 'largest-contentful-paint', buffered: true }))`

const results = []
for (const p of PROFILES) {
  const b = await launch() // fresh profile: cold cache
  try {
    await b.viewport(p.width, p.height, p.scale)
    await b.send('Emulation.setCPUThrottlingRate', { rate: p.cpu })
    const r = { profile: p.name, cpu_slowdown: p.cpu, viewport: `${p.width}x${p.height}` }

    await b.open(`${BASE}/`)
    await b.until(`document.querySelectorAll('main a[href^="/pet/"] img').length >= 2`, 'feed cards')
    r.feed_cards_ms = Math.round(await b.evaluate('performance.now()'))
    r.feed_lcp_ms = await b.evaluate(lcp)

    await b.open(`${BASE}/list`)
    await b.until(`document.querySelector('main')?.innerText.includes('Chance of waiting more than 100 days')`, 'adoption model', 120000)
    r.adoption_model_ready_ms = Math.round(await b.evaluate('performance.now()'))

    const scores = []
    for (const [i, file] of photos.entries()) {
      const prev = await b.evaluate(`document.querySelector('main img[src^="blob:"]')?.src ?? ''`)
      const t0 = Date.now()
      await b.setFiles('main input[type=file]', [file])
      await b.until(`(document.querySelector('main img[src^="blob:"]')?.src ?? '') !== ${JSON.stringify(prev)}`, 'photo shown', 300000)
      await b.until(`!document.querySelector('main input[type=file]').disabled`, 'photo scored', 300000)
      const ms = Number(/scored on your device in (\d+) ms/.exec(await b.evaluate(`document.querySelector('main').innerText`))?.[1])
      if (!Number.isFinite(ms)) throw new Error('no scoring time shown')
      if (i === 0) r.first_photo_total_ms = Date.now() - t0 // local fetch + compile + first inference
      else scores.push(ms)
    }
    r.photo_inference_ms_median = median(scores)
    r.photo_inference_ms_runs = scores
    results.push(r)
    console.log(r)
  } finally { await b.close() }
}

const bytes = JSON.parse(readFileSync('../artifacts/page_bytes.json', 'utf8'))
const dl = (n, net) => Math.round((n * 8) / (net.mbps * 1e6) * 1000 + 3 * net.rtt_ms) // + DNS/TLS/request round trips
const download_ms = Object.fromEntries(Object.entries(NETWORKS).map(([k, net]) => [k, {
  ...net, shell: dl(bytes.shell_bytes, net), feed_with_photos: dl(bytes.feed_bytes, net), pet_page: dl(bytes.pet_page_bytes, net),
  photo_model_once: dl(bytes.photo_model_bytes, net) }]))
const out = { measured: new Date().toISOString().slice(0, 10), base: BASE, method: 'headless Chrome, CDP CPU throttling, cold cache per profile; '
  + 'inference = the time the page itself reports per photo, after the first; network not throttled (see download_ms)', results, download_ms }
writeFileSync('../artifacts/mobile_latency.json', JSON.stringify(out, null, 1) + '\n')
console.log('wrote artifacts/mobile_latency.json', JSON.stringify(download_ms))
