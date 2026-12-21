// Evaluator for models exported by src/fullbowl/export_lgbm.py (format fullbowl-gbm-v1).
// Mirrors export_lgbm.predict_raw line-for-line; parity is checked by tools/parity_test.

export interface Tree {
  f: number[]; t: number[]; k: number[]; d: number[]
  l: number[]; r: number[]; c: (number[] | null)[]; v: number[]; m: string[]
}
export interface GbmModel {
  format: 'fullbowl-gbm-v1'
  objective: string
  num_class: number
  num_tree_per_iteration: number
  features: string[]
  trees: Tree[]
  meta: Record<string, unknown>
}

/** x: feature values in model.features order; NaN = missing. Returns raw scores per class. */
export function predictRaw(model: GbmModel, x: number[]): number[] {
  const K = model.num_tree_per_iteration
  const out = new Array<number>(K).fill(0)
  model.trees.forEach((tr, ti) => {
    const cls = ti % K
    if (tr.f.length === 0) { out[cls] += tr.v[0]; return }
    let node = 0
    while (node >= 0) {
      const xv0 = x[tr.f[node]]
      let miss = Number.isNaN(xv0)
      if (tr.k[node] === 1) { // categorical: NaN/negative/unseen -> right (LightGBM semantics)
        const inSet = !miss && xv0 >= 0 && (tr.c[node] as number[]).includes(Math.trunc(xv0))
        node = inSet ? tr.l[node] : tr.r[node]
        continue
      }
      if (tr.m[node] === 'Zero' && !miss && xv0 === 0) miss = true
      let goLeft: boolean
      if (miss && tr.m[node] !== 'None') {
        goLeft = tr.d[node] === 1
      } else {
        goLeft = (miss ? 0 : xv0) <= tr.t[node]
      }
      node = goLeft ? tr.l[node] : tr.r[node]
    }
    out[cls] += tr.v[~node]
  })
  return out
}

export function softmax(z: number[]): number[] {
  const m = Math.max(...z)
  const e = z.map((v) => Math.exp(v - m))
  const s = e.reduce((a, b) => a + b, 0)
  return e.map((v) => v / s)
}

export const sigmoid = (z: number) => 1 / (1 + Math.exp(-z))

export async function loadGbm(url: string): Promise<GbmModel> {
  const res = await fetch(url, { cache: 'no-cache' })
  if (!res.ok) throw new Error(`model fetch failed: ${url} (${res.status})`)
  return res.json()
}
