// On-device models: DINOv2-small weight-only int8 (ONNX, float32 arithmetic) -> photo embedding -> appeal head + Need Engine photo head,
// then the exported LightGBM Need Engine. Mirrors src/fullbowl/embed.py, notebooks/m1_final.py.
// Nothing leaves the browser: the photo is decoded, embedded and scored locally.
import * as ort from 'onnxruntime-web'
export { ort }
import { loadGbm, predictRaw, softmax, type GbmModel } from './gbm'
import { loadSquare, squareFrom, toTensor, SIZE, type Crop, type Norm } from './preprocess'

interface LinearHead { w: number[]; b: number; onnx?: string; mean?: [number, number, number]; std?: [number, number, number]; percentiles?: number[] }

export interface Models {
  session: ort.InferenceSession
  appeal: LinearHead
  photo: LinearHead
  need: GbmModel
}

let loading: Promise<Models> | null = null
export function loadModels(onProgress?: (msg: string) => void): Promise<Models> {
  return (loading ??= (async () => {
    onProgress?.('Loading the photo model (24 MB, cached after the first visit)…')
    const appeal = await fetch('/models/appeal_head.json').then((r) => r.json() as Promise<LinearHead>)
    const [session, photo, need] = await Promise.all([
      ort.InferenceSession.create(appeal.onnx!, { executionProviders: ['wasm'] }),
      fetch('/models/need_photo_head.json').then((r) => r.json() as Promise<LinearHead>),
      loadGbm('/models/need_engine.json'),
    ])
    return { session, appeal, photo, need }
  })().catch((e) => { loading = null; throw e }))
}

const dot = (w: number[], x: Float32Array) => { let s = 0; for (let i = 0; i < w.length; i++) s += w[i] * x[i]; return s }

/** CLS token concatenated with the mean of the patch tokens (embed.pool, "cls_mean"). */
export async function embedPhoto(m: Models, file: Blob): Promise<Float32Array> {
  return embedSquare(m, await loadSquare(file))
}

/** Embed one square crop of an already decoded image (Pawtrait Studio scores several crops per photo). */
export function embedCrop(m: Models, bmp: ImageBitmap, crop: Crop): Promise<Float32Array> {
  return embedSquare(m, squareFrom(bmp, crop))
}

async function embedSquare(m: Models, sq: Float64Array): Promise<Float32Array> {
  const norm: Norm = { mean: m.appeal.mean!, std: m.appeal.std! }
  const x = toTensor(sq, norm)
  const out = await m.session.run({ pixel_values: new ort.Tensor('float32', x, [1, 3, SIZE, SIZE]) })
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
export function scorePhoto(m: Models, e: Float32Array): PhotoScores {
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

export function needProba(m: Models, l: Listing, photo: PhotoScores | null): number[] {
  const derived: Record<string, number> = {
    is_mixed: l.Breed1 === 307 || (l.Breed2 !== 0 && l.Breed2 !== l.Breed1) ? 1 : 0,
    has_name: l.Name.trim() ? 1 : 0,
    desc_words: l.Description.trim() ? l.Description.trim().split(/\s+/).length : 0,
    appeal: photo ? photo.appeal : NaN,
    photo_score: photo ? photo.photoScore : NaN,
  }
  const x = m.need.features.map((f) => (f in derived ? derived[f] : (l as unknown as Record<string, number>)[f]))
  return softmax(predictRaw(m.need, x))
}
