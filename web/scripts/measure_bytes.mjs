// Bytes a visitor downloads per page, measured from the production build (run `npx vite build --manifest` first).
// Text and WebAssembly are counted brotli-compressed (quality 11, as served by Vercel's CDN; the deployed model was
// checked: 22.2 MB over the wire); JPEG photos and woff2 fonts are counted as stored (already compressed).
// API responses are measured in scripts/measure_functions.ts. Output: ../artifacts/page_bytes.json
// Usage (from web/): node scripts/measure_bytes.mjs
import { brotliCompressSync, constants } from 'node:zlib'
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'

const br = (f) => brotliCompressSync(readFileSync(f), { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length
const raw = (f) => statSync(f).size
const man = JSON.parse(readFileSync('dist/.vite/manifest.json', 'utf8'))

/** A chunk plus everything it imports statically (not its dynamic imports), each file once. */
function closure(key, seen = new Set()) {
  const c = man[key]
  if (!c || seen.has(c.file)) return seen
  seen.add(c.file)
  for (const css of c.css ?? []) seen.add(css)
  for (const i of c.imports ?? []) closure(i, seen)
  return seen
}
const size = (files) => [...files].reduce((s, f) => s + (f.endsWith('.woff2') ? raw(`dist/${f}`) : br(`dist/${f}`)), 0)

const shell = closure('index.html')
const fonts = readdirSync('dist/assets').filter((f) => /^inter-latin-wght-normal.*\.woff2$/.test(f)).map((f) => `assets/${f}`)
const shellBytes = size(shell) + br('dist/index.html') + size(fonts)
const lazy = (page) => size([...closure(`src/pages/${page}.tsx`)].filter((f) => !shell.has(f)))

const photos = readdirSync('public/demo/pets').map((f) => raw(`public/demo/pets/${f}`))
const photoAvg = Math.round(photos.reduce((a, b) => a + b, 0) / photos.length)
const ortJs = Object.values(man).find((c) => /ort\.bundle/.test(c.file))
const wasm = readdirSync('dist/assets').find((f) => f.endsWith('.wasm'))
const onnx = readdirSync('public/models').find((f) => f.endsWith('.onnx'))
const json = (f) => br(`public/${f}`)
const photoModel = br(`dist/${ortJs.file}`) + br(`dist/assets/${wasm}`) + br(`public/models/${onnx}`)
  + json('models/appeal_head.json') + json('models/need_photo_head.json')

const FEED_PHOTOS = 24 // photos a visitor scrolls past on the feed (it lazy-loads all 96)
const out = {
  measured: new Date().toISOString().slice(0, 10),
  method: 'brotli q11 for text and wasm; JPEG and woff2 as stored; first visit, empty cache',
  shell_bytes: shellBytes,
  feed_bytes: shellBytes + json('demo/pets.json') + FEED_PHOTOS * photoAvg,
  feed_photos_assumed: FEED_PHOTOS,
  pet_page_bytes: photoAvg + json('demo/rescuers.json'),
  photo_avg_bytes: photoAvg,
  listing_preview_bytes: lazy('ListPet') + json('models/need_engine.json') + json('models/care_costs.json') + json('models/labels.json'),
  studio_page_bytes: lazy('Studio'),
  missions_page_bytes: lazy('Missions'),
  rescuers_page_bytes: lazy('Rescuers'),
  models_page_bytes: json('models/evidence.json'),
  photo_model_bytes: photoModel,
  photo_model_parts: { ort_js: br(`dist/${ortJs.file}`), ort_wasm: br(`dist/assets/${wasm}`), onnx: br(`public/models/${onnx}`) },
}
writeFileSync('../artifacts/page_bytes.json', JSON.stringify(out, null, 1))
const mb = (b) => (b / 1e6).toFixed(2) + ' MB'
console.log(Object.entries(out).filter(([k]) => k.endsWith('_bytes')).map(([k, v]) => `${k} ${mb(v)}`).join('\n'))
