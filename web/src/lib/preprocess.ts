// Browser port of src/fullbowl/embed.py preprocessing. Keep the two in lock-step:
//  1. decode with EXIF orientation applied (createImageBitmap 'from-image')
//  2. center square crop at original resolution
//  3. exact area-average resize to SIZE x SIZE (separable, fractional coverage)
//  4. scale to [0,1], normalize with mean/std, NCHW float32

export const SIZE = 224

export interface Norm {
  mean: [number, number, number]
  std: [number, number, number]
}

/** Row-normalized weight matrix W (nOut x nIn), identical to embed._area_weights. */
function areaWeights(nIn: number, nOut: number): Float64Array {
  const W = new Float64Array(nOut * nIn)
  const scale = nIn / nOut
  for (let o = 0; o < nOut; o++) {
    const lo = o * scale
    const hi = (o + 1) * scale
    const i0 = Math.floor(lo)
    const i1 = Math.min(Math.ceil(hi), nIn)
    for (let i = i0; i < i1; i++) {
      W[o * nIn + i] = (Math.min(hi, i + 1) - Math.max(lo, i)) / scale
    }
  }
  return W
}

/** Decode a File/Blob with EXIF orientation applied. */
export function decode(src: Blob): Promise<ImageBitmap> {
  return createImageBitmap(src, { imageOrientation: 'from-image' })
}

/** A square region of a decoded image, in its pixel coordinates. */
export interface Crop { left: number; top: number; size: number }

/** The model's default view: the centred square (embed.load_square). */
export function centerCrop(w: number, h: number): Crop {
  const s = Math.min(w, h)
  return { left: Math.floor((w - s) / 2), top: Math.floor((h - s) / 2), size: s }
}

/** A square crop of a decoded image -> SIZE*SIZE*3 RGB Float64Array in [0,255]. */
export function squareFrom(bmp: ImageBitmap, c: Crop): Float64Array {
  const canvas = new OffscreenCanvas(c.size, c.size)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(bmp, c.left, c.top, c.size, c.size, 0, 0, c.size, c.size) // 1:1 copy, no resampling
  return areaResize(ctx.getImageData(0, 0, c.size, c.size).data, c.size, SIZE)
}

/** Decode a File/Blob into its centred square, SIZE*SIZE*3 RGB in [0,255] (the parity-tested path). */
export async function loadSquare(src: Blob): Promise<Float64Array> {
  const bmp = await decode(src)
  try { return squareFrom(bmp, centerCrop(bmp.width, bmp.height)) } finally { bmp.close() }
}

/** Separable area resize of an s x s RGBA buffer to n x n RGB (rows first, then columns). */
export function areaResize(rgba: Uint8ClampedArray, s: number, n: number): Float64Array {
  const W = areaWeights(s, n)
  // nonzero window [lo[o], hi[o]) of each output index, so each pass is O(input) not O(input*n)
  const lo = new Int32Array(n), hi = new Int32Array(n)
  for (let o = 0; o < n; o++) {
    lo[o] = Math.floor((o * s) / n)
    hi[o] = Math.min(Math.ceil(((o + 1) * s) / n), s)
  }
  // pass 1: resize rows -> tmp (n x s x 3)
  const tmp = new Float64Array(n * s * 3)
  for (let o = 0; o < n; o++) {
    for (let i = lo[o]; i < hi[o]; i++) {
      const w = W[o * s + i]
      const src = i * s * 4
      const dst = o * s * 3
      for (let j = 0; j < s; j++) {
        tmp[dst + j * 3] += w * rgba[src + j * 4]
        tmp[dst + j * 3 + 1] += w * rgba[src + j * 4 + 1]
        tmp[dst + j * 3 + 2] += w * rgba[src + j * 4 + 2]
      }
    }
  }
  // pass 2: resize columns -> out (n x n x 3)
  const out = new Float64Array(n * n * 3)
  for (let r = 0; r < n; r++) {
    for (let o = 0; o < n; o++) {
      let a = 0, b = 0, c = 0
      for (let j = lo[o]; j < hi[o]; j++) {
        const w = W[o * s + j]
        const k = (r * s + j) * 3
        a += w * tmp[k]; b += w * tmp[k + 1]; c += w * tmp[k + 2]
      }
      const d = (r * n + o) * 3
      out[d] = a; out[d + 1] = b; out[d + 2] = c
    }
  }
  return out
}

/** HWC [0,255] -> normalized NCHW Float32Array (1 x 3 x n x n). */
export function toTensor(sq: Float64Array, norm: Norm, n = SIZE): Float32Array {
  const out = new Float32Array(3 * n * n)
  for (let p = 0; p < n * n; p++) {
    for (let c = 0; c < 3; c++) {
      out[c * n * n + p] = (sq[p * 3 + c] / 255 - norm.mean[c]) / norm.std[c]
    }
  }
  return out
}
