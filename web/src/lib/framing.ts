import { centerCrop, type Crop } from './preprocess'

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
    for (const fy of [0, 0.5, 1]) for (const fx of [0, 0.5, 1])
      out.push({ left: Math.round(fx * (w - z)), top: Math.round(fy * (h - z)), size: z })
  }
  // drop exact duplicates (square photos produce some)
  return out.filter((c, i) => out.findIndex((d) => d.left === c.left && d.top === c.top && d.size === c.size) === i)
}
