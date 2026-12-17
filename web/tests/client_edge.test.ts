// Edge cases on the visitor's side, with the browser's network and WebAssembly simulated:
//   1  the adoption prediction needs only the adoption model (1 MB, no WebAssembly): it works without a photo model
//   2  a failed download (offline, or a server error) rejects, is forgotten, and a retry succeeds
//   3  a browser without WebAssembly: the photo model is refused before anything is downloaded
//   4  messages say what happened and what to do (offline, unsupported, other), never a raw error
//   5  rescuer onboarding rules: display names without contact details, the 16 states, the 4-item checklist
// Run: npx tsx tests/client_edge.test.ts
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CHECKLIST, MY_STATES, validRescuerName } from '../src/lib/rescuers.js'

const files: Record<string, string> = {
  '/models/need_engine.json': readFileSync(new URL('../public/models/need_engine.json', import.meta.url), 'utf8'),
}
let mode: 'ok' | 'offline' | '500' = 'ok'
let calls = 0
globalThis.fetch = (async (url: string) => {
  calls++
  if (mode === 'offline') throw new TypeError('Failed to fetch')
  if (mode === '500' || !(url in files)) return new Response('err', { status: mode === '500' ? 500 : 404 })
  return new Response(files[url], { status: 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch
const setOnline = (onLine: boolean) => Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true })

const { canRunPhotoModel, loadNeed, loadPhotoModels, modelErrorMessage, needProba, PHOTO_MODEL_MB } = await import('../src/lib/models.js')

// The size shown before the download is the measured one (web/scripts/measure_bytes.mjs → artifacts/page_bytes.json).
const measured = JSON.parse(readFileSync(new URL('../../artifacts/page_bytes.json', import.meta.url), 'utf8')).photo_model_bytes
assert.equal(PHOTO_MODEL_MB, Math.round(measured / 1e6), `PHOTO_MODEL_MB ${PHOTO_MODEL_MB} != measured ${(measured / 1e6).toFixed(1)} MB`)
const listing = {
  Type: 1, Age: 24, Breed1: 307, Breed2: 0, Gender: 2, Color1: 2, Color2: 7, Color3: 0, MaturitySize: 2, FurLength: 1,
  Vaccinated: 2, Dewormed: 2, Sterilized: 2, Health: 1, Quantity: 1, Fee: 0, State: 41326, VideoAmt: 0, PhotoAmt: 0,
  Name: 'Coco', Description: 'Friendly girl rescued from a construction site.',
}

// 2 then 1: offline, then a server error, then a retry that works
setOnline(false); mode = 'offline'
await assert.rejects(loadNeed(), 'offline download rejects')
assert.match(modelErrorMessage('adoption'), /You are offline/)
setOnline(true); mode = '500'
await assert.rejects(loadNeed(), 'a 500 response rejects instead of parsing an error page')
assert.equal(modelErrorMessage('adoption'), 'The adoption model could not be loaded. Check your connection and try again.')
mode = 'ok'
const need = await loadNeed()
assert.equal(await loadNeed(), need, 'loaded once, then cached')
const p = needProba(need, listing, null)
assert.equal(p.length, 5); assert.ok(Math.abs(p.reduce((a, b) => a + b, 0) - 1) < 1e-9, 'class probabilities sum to 1')
assert.ok(p[4] > 0 && p[4] < 1, 'long-stay probability without any photo model')
const withPhotos = needProba(need, { ...listing, PhotoAmt: 3 }, null)
assert.notDeepEqual(withPhotos, p, 'the photo count still informs the prediction')

// 3 and 4: no WebAssembly
const wasm = globalThis.WebAssembly
assert.equal(canRunPhotoModel(), true)
// @ts-expect-error simulate an old browser
delete globalThis.WebAssembly
calls = 0
assert.equal(canRunPhotoModel(), false)
await assert.rejects(loadPhotoModels(), /WebAssembly unavailable/)
assert.equal(calls, 0, 'nothing downloaded for a browser that cannot run it')
assert.match(modelErrorMessage('photo'), /WebAssembly is unavailable.*recent Chrome/)
globalThis.WebAssembly = wasm
for (const m of [modelErrorMessage('photo'), modelErrorMessage('adoption')]) assert.doesNotMatch(m, /TypeError|undefined|\[object/)

// 5
for (const ok of ['Kind Paws Shelter', 'Persatuan Haiwan K.L. (2019)', "Mei Ling's Rescue", 'Ánh & Friends']) assert.ok(validRescuerName(ok), ok)
for (const no of ['ab', 'Paws a@b.co', 'see https://x', 'Call 0123456789', 'x'.repeat(61), 'wa: 60123', '<script>']) assert.ok(!validRescuerName(no), no)
assert.equal(MY_STATES.length, 16); assert.equal(new Set(MY_STATES).size, 16)
assert.deepEqual(CHECKLIST.map((c) => c.key), ['account', 'identity', 'bank', 'reporting'])

console.log('PASS client edge cases: photo model size matches the measurement; adoption prediction works without the photo model; offline and server errors reject, ' +
  'are retried and explained; no-WebAssembly browsers are told why and download nothing; rescuer name rules')
