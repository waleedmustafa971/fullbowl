// On-device models: DINOv2-small weight-only int8 (ONNX, float32 arithmetic) -> photo embedding -> appeal head + Need Engine photo head,
// then the exported LightGBM Need Engine. Mirrors src/fullbowl/embed.py, notebooks/m1_final.py.
// Nothing leaves the browser: the photo is decoded, embedded and scored locally.
// onnxruntime-web (0.4 MB of JavaScript, plus its 29.5 MB WebAssembly file) loads only when a photo is scored.
import type * as Ort from 'onnxruntime-web'
import { loadGbm, predictRaw, softmax, type GbmModel } from './gbm.js'
import { loadSquare, squareFrom, toTensor, SIZE, type Crop, type Norm } from './preprocess.js'

interface LinearHead { w: number[]; b: number; onnx?: string; mean?: [number, number, number]; std?: [number, number, number]; percentiles?: number[] }

/** The photo model: one ONNX file plus two small linear heads. Needs WebAssembly. */
export interface PhotoModels {
  ort: typeof Ort
  session: Ort.InferenceSession
  appeal: LinearHead
  photo: LinearHead
}
export interface Models extends PhotoModels { need: GbmModel }

/** What the first photo downloads, compressed, as measured by web/scripts/measure_bytes.mjs: 26,243,088 bytes (model
 *  22.0 MB + ONNX Runtime WebAssembly 4.1 MB + its JavaScript 0.1 MB, brotli, 2026-12-17). Shown before anyone downloads
 *  it. tests/client_edge.test.ts checks it against artifacts/page_bytes.json. */
export const PHOTO_MODEL_MB = 26
/** Seconds to score one photo after the model is loaded, median, measured by web/scripts/measure_mobile.mjs on the
 *  production build: a laptop, and a phone with a 4× slower CPU (Lighthouse's mobile setting). Tested against
 *  artifacts/mobile_latency.json. */
export const PHOTO_SECONDS = { laptop: 2, phone: 7 }

/** Shown before anyone downloads the photo model. */
export const photoModelNotice = () =>
  `The first photo downloads the ${PHOTO_MODEL_MB} MB photo model once (cached afterwards; on mobile data, Wi-Fi is kinder). ` +
  `Each photo then takes about ${PHOTO_SECONDS.laptop} s on a laptop and ${PHOTO_SECONDS.phone} s on a slower phone.`

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: 'no-cache' }) // always revalidate: a stale copy from an older deploy can break the page
  if (!r.ok) throw new Error(`${url}: ${r.status}`)
  return r.json() as Promise<T>
}

/** True when this browser can run the ONNX photo model at all. */
export const canRunPhotoModel = () => typeof WebAssembly === 'object' && typeof WebAssembly.instantiate === 'function'

// Two independent loads: the adoption model (1 MB, no WebAssembly) works even when the photo model cannot load,
// so a listing without a photo is always scored. A failed load is forgotten, so the next attempt retries.
let needLoading: Promise<GbmModel> | null = null
export function loadNeed(): Promise<GbmModel> {
  return (needLoading ??= loadGbm('/models/need_engine.json').catch((e) => { needLoading = null; throw e }))
}

let photoLoading: Promise<PhotoModels> | null = null
export function loadPhotoModels(onProgress?: (msg: string) => void): Promise<PhotoModels> {
  if (!canRunPhotoModel()) return Promise.reject(new Error('WebAssembly unavailable'))
  return (photoLoading ??= (async () => {
    onProgress?.(`Loading the photo model (${PHOTO_MODEL_MB} MB, cached after the first time)…`)
    const [ort, appeal] = await Promise.all([import('onnxruntime-web'), getJson<LinearHead>('/models/appeal_head.json')])
    const [session, photo] = await Promise.all([
      ort.InferenceSession.create(appeal.onnx!, { executionProviders: ['wasm'] }),
      getJson<LinearHead>('/models/need_photo_head.json'),
    ])
    return { ort, session, appeal, photo }
  })().catch((e) => { photoLoading = null; throw e }))
}

export async function loadModels(onProgress?: (msg: string) => void): Promise<Models> {
  const [p, need] = await Promise.all([loadPhotoModels(onProgress), loadNeed()])
  return { ...p, need }
}

/** What to tell a person when a model did not load: the likely cause and what to do, never a stack trace. */
export function modelErrorMessage(what: 'photo' | 'adoption' = 'photo'): string {
  if (what === 'photo' && !canRunPhotoModel())
    return 'This browser cannot run the on-device photo model (WebAssembly is unavailable). Try a recent Chrome, Edge, Firefox or Safari.'
  if (typeof navigator !== 'undefined' && navigator.onLine === false)
    return `You are offline, so the ${what} model could not be downloaded. Reconnect and try again.`
  return `The ${what} model could not be loaded. Check your connection and try again.`
}

const dot = (w: number[], x: Float32Array) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s }

/** CLS token concatenated with the mean of the patch tokens (embed.pool, "cls_mean"). */
export async function embedPhoto(m: PhotoModels, file: Blob): Promise<Float32Array> {
  return embedSquare(m, await loadSquare(file))
}

/** Embed one square crop of an already decoded image (Pawtrait Studio scores several crops per photo). */
export function embedCrop(m: PhotoModels, bmp: ImageBitmap, crop: Crop): Promise<Float32Array> {
  return embedSquare(m, squareFrom(bmp, crop))
}

async function embedSquare(m: PhotoModels, sq: Float64Array): Promise<Float32Array> {
  const norm: Norm = { mean: m.appeal.mean!, std: m.appeal.std! }
  const x = toTensor(sq, norm)
  const out = await m.session.run({ pixel_values: new m.ort.Tensor('float32', x, [1, 3, SIZE, SIZE]) })
  const h = out.last_hidden_state.data as Float32Array // (1, 1+N, D)
  const [, T, D] = out.last_hidden_state.dims as number[]
  const e = new Float32Array(2 * D)
  for (let d = 0; d < D; d++) {
    e[d] = h[d]
    let s = 0
    for (let t = 1; t < T; t++) s += h[t * D + d]
    e[D + d] = s / (T - 1)
  }
  return e
}

export interface PhotoScores { appeal: number; appealPct: number; photoScore: number }
export function scorePhoto(m: PhotoModels, e: Float32Array): PhotoScores {
  const appeal = dot(m.appeal.w, e) + m.appeal.b
  const p = m.appeal.percentiles ?? []
  let pct = 0
  while (pct < 100 && p[pct + 1] <= appeal) pct++
  return { appeal, appealPct: pct, photoScore: dot(m.photo.w, e) + m.photo.b }
}

/** Listing fields in the PetFinder schema (codes as in the dataset). */
export interface Listing {
  Type: number; Age: number; Breed1: number; Breed2: number; Gender: number
  Color1: number; Color2: number; Color3: number; MaturitySize: number; FurLength: number
  Vaccinated: number; Dewormed: number; Sterilized: number; Health: number
  Quantity: number; Fee: number; State: number; VideoAmt: number; PhotoAmt: number
  Name: string; Description: string
}

export function needProba(need: GbmModel, l: Listing, photo: PhotoScores | null): number[] {
  const derived: Record<string, number> = {
    is_mixed: l.Breed1 === 307 || (l.Breed2 !== 0 && l.Breed2 !== l.Breed1) ? 1 : 0,
    has_name: l.Name.trim() ? 1 : 0,
    desc_words: l.Description.trim() ? l.Description.trim().split(/\s+/).length : 0,
    appeal: photo ? photo.appeal : NaN,
    photo_score: photo ? photo.photoScore : NaN,
  }
  const x = need.features.map((f) => (f in derived ? derived[f] : (l as unknown as Record<string, number>)[f]))
  return softmax(predictRaw(need, x))
}
