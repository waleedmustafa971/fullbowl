import { centerCrop, type Crop } from './preprocess.js'

/** Square crops to try: the model's default (centre), full-height/width squares at both ends of a long photo,
 *  and 80% squares on a 3×3 grid (skipped when that would mean upscaling below 320 px). */
export function framings(w: number, h: number): Crop[] {
  const out: Crop[] = [centerCrop(w, h)]
  const s = Math.min(w, h)
  if (Math.max(w, h) >= 1.15 * s) {
    out.push({ left: 0, top: 0, size: s }, { left: w - s, top: h - s, size: s })
  }
  const z = Math.round(0.8 * s)
  if (z >= 320) {
    // most promising first (centre, then edge middles, then corners), so a time budget keeps the best candidates
    for (const [fx, fy] of [[0.5, 0.5], [0.5, 0], [0.5, 1], [0, 0.5], [1, 0.5], [0, 0], [1, 0], [0, 1], [1, 1]])
      out.push({ left: Math.round(fx * (w - z)), top: Math.round(fy * (h - z)), size: z })
  }
  // drop exact duplicates (square photos produce some)
  return out.filter((c, i) => out.findIndex((d) => d.left === c.left && d.top === c.top && d.size === c.size) === i)
}

/** How long the framing search may take. On a slow phone one photo takes ~7 s (artifacts/mobile_latency.json). */
export const FRAMING_BUDGET_MS = 20000

/** How many of `available` crops to try, given this device's measured time per photo: as many as fit in the budget,
 *  at least 4 (centre, both ends, centre zoom) and never more than are available. Unknown speed tries them all. */
export function framingCount(msPerPhoto: number | null, available: number): number {
  if (!msPerPhoto || !Number.isFinite(msPerPhoto) || msPerPhoto <= 0) return available
  return Math.min(available, Math.max(4, Math.floor(FRAMING_BUDGET_MS / msPerPhoto)))
}
