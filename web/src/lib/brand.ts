// FullBowl logo geometry (64×64 units), shared by the React logo, the canvas share cards and the static icons in
// public/ (favicon.svg, logo.svg, PNG icons). The mark: a bowl filled to the brim, with a paw whose main pad is a
// heart rising out of it.

export const BRAND = {
  orange: '#d46d10',
  orangeLight: '#f6a54a',
  orangeMid: '#ef8a1f',
  orangeDeep: '#c2600c',
  ink: '#2a2118',
  paw: '#3b2a1c',
  cream: '#fff8ef',
}

/** Bowl with a rounded rim. */
export const BOWL_PATH =
  'M4 33a3 3 0 0 1 3-3h50a3 3 0 0 1 3 3v1a3 3 0 0 1-3 3h-1.2C54.4 47.2 45.9 55 36 55h-8C18.1 55 9.6 47.2 8.2 37H7a3 3 0 0 1-3-3z'
/** Soft highlight on the bowl's left flank. */
export const SHINE_PATH = 'M13 40.5c1.6 5.2 5.6 9 10.6 10.3'
/** Heart-shaped main pad (its tip tucks behind the rim). */
export const HEART_PATH =
  'M32 40C23.4 33.6 19.6 29.4 19.6 24.6c0-3.7 2.8-6.4 6.3-6.4 2.6 0 4.6 1.4 6.1 3.6 1.5-2.2 3.5-3.6 6.1-3.6 3.5 0 6.3 2.7 6.3 6.4 0 4.8-3.8 9-12.4 15.4z'
/** Toe beans: [cx, cy, rx, ry, rotation in degrees]. */
export const TOES: [number, number, number, number, number][] = [
  [17.6, 15.6, 3.2, 4, -28],
  [26.4, 9.8, 3.3, 4.3, -10],
  [37.6, 9.8, 3.3, 4.3, 10],
  [46.4, 15.6, 3.2, 4, 28],
]
/** The paw is drawn at 90% around the vertical axis, nudged up so the whole heart shows. */
export const PAW_TRANSFORM = { tx: 3.2, ty: -2.6, s: 0.9 }

/** Draw the logo mark on a canvas, `size` px square with its top-left corner at (x, y). */
export function drawLogoMark(g: CanvasRenderingContext2D, x: number, y: number, size: number, bg: string = BRAND.cream): void {
  const k = size / 64
  g.save()
  g.translate(x, y)
  g.scale(k, k)

  g.save()
  g.translate(PAW_TRANSFORM.tx, PAW_TRANSFORM.ty)
  g.scale(PAW_TRANSFORM.s, PAW_TRANSFORM.s)
  g.fillStyle = BRAND.paw
  g.fill(new Path2D(HEART_PATH))
  for (const [cx, cy, rx, ry, rot] of TOES) {
    g.beginPath()
    g.ellipse(cx, cy, rx, ry, (rot * Math.PI) / 180, 0, Math.PI * 2)
    g.fill()
  }
  g.restore()

  const bowl = new Path2D(BOWL_PATH)
  g.lineWidth = 2.4
  g.strokeStyle = bg
  g.stroke(bowl) // separates the rim from the heart's tip
  const grad = g.createLinearGradient(0, 30, 0, 55)
  grad.addColorStop(0, BRAND.orangeLight)
  grad.addColorStop(1, BRAND.orange)
  g.fillStyle = grad
  g.fill(bowl)
  g.lineWidth = 2.2
  g.lineCap = 'round'
  g.strokeStyle = 'rgba(255,255,255,0.45)'
  g.stroke(new Path2D(SHINE_PATH))
  g.restore()
}

const toesSvg = () => TOES.map(([cx, cy, rx, ry, r]) =>
  `<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${r} ${cx} ${cy})"/>`).join('')
const pawSvg = (fill: string) =>
  `<g fill="${fill}" transform="translate(${PAW_TRANSFORM.tx} ${PAW_TRANSFORM.ty}) scale(${PAW_TRANSFORM.s})"><path d="${HEART_PATH}"/>${toesSvg()}</g>`

/** The mark as a standalone SVG string. `bg` is the colour behind it (separates the rim from the heart). */
export const logoMarkSvg = (bg: string = BRAND.cream, size?: number) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"${size ? ` width="${size}" height="${size}" aria-hidden="true"` : ''}>
<defs><linearGradient id="fb-b" x1="0" y1="30" x2="0" y2="55" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="${BRAND.orangeLight}"/><stop offset="1" stop-color="${BRAND.orange}"/></linearGradient></defs>
${pawSvg(BRAND.paw)}<path d="${BOWL_PATH}" fill="url(#fb-b)" stroke="${bg}" stroke-width="2.4" paint-order="stroke"/>
<path d="${SHINE_PATH}" stroke="#fff" stroke-opacity=".45" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>`

/** App icon: cream mark on an orange rounded square. The rim's separating stroke uses the tile's gradient mapped
 *  into the inner group's coordinates, so it is invisible against the background. */
export const appIconSvg = (radius = 14) => {
  const k = 0.8, ox = 6.4, oy = 7.6 // inner group: outer = o + k * inner
  const y0 = (0 - oy) / k, y1 = (64 - oy) / k
  const stops = `<stop offset="0" stop-color="${BRAND.orangeMid}"/><stop offset="1" stop-color="${BRAND.orangeDeep}"/>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<defs><linearGradient id="t" x1="0" y1="0" x2="0" y2="64" gradientUnits="userSpaceOnUse">${stops}</linearGradient>
<linearGradient id="ti" x1="0" y1="${y0}" x2="0" y2="${y1}" gradientUnits="userSpaceOnUse">${stops}</linearGradient></defs>
<rect width="64" height="64" rx="${radius}" fill="url(#t)"/>
<g transform="translate(${ox} ${oy}) scale(${k})">${pawSvg(BRAND.cream)}<path d="${BOWL_PATH}" fill="${BRAND.cream}" stroke="url(#ti)" stroke-width="3" paint-order="stroke"/></g></svg>`
}
