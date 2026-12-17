// Share-card renderer (canvas, on device). Used by Pawtrait Studio (a pet owner's own photo) and Missions
// (a listed rescue pet, with a QR code to the sharer's personal link).
import qrcode from 'qrcode-generator'
import { drawLogoMark } from './brand'

export interface CardSpec {
  image: CanvasImageSource
  /** square region of the image to show, in its own pixel coordinates */
  crop: { left: number; top: number; size: number }
  kicker: string // small line above the title
  title: string
  lines: string[] // up to 3 short lines under the title
  badge?: string // round badge in the photo's corner (e.g. "Top 12%")
  qrUrl?: string
  footer: string
  watermark?: boolean
}

export const CARD_W = 1080, CARD_H = 1350
const BG = '#fff8ef', INK = '#2a2118', ACCENT = '#d46d10', MUTED = 'rgba(42,33,24,0.62)'

/** Draw at `scale` × 1080×1350 (1 = standard, 2 = full resolution). */
export function drawCard(canvas: HTMLCanvasElement, c: CardSpec, scale = 1): void {
  canvas.width = CARD_W * scale
  canvas.height = CARD_H * scale
  const g = canvas.getContext('2d')!
  g.setTransform(scale, 0, 0, scale, 0, 0)
  g.imageSmoothingQuality = 'high'
  g.fillStyle = BG
  g.fillRect(0, 0, CARD_W, CARD_H)

  // photo: 960×960 rounded square
  const P = 60, S = 960, R = 48
  g.save()
  roundRect(g, P, P, S, S, R)
  g.clip()
  g.drawImage(c.image, c.crop.left, c.crop.top, c.crop.size, c.crop.size, P, P, S, S)
  g.restore()

  if (c.badge) {
    const cx = P + S - 110, cy = P + 110
    g.fillStyle = ACCENT
    g.beginPath(); g.arc(cx, cy, 82, 0, Math.PI * 2); g.fill()
    g.fillStyle = '#fff'
    g.textAlign = 'center'
    g.font = '700 34px "Inter Variable", Inter, system-ui, sans-serif'
    wrap(g, c.badge, 130).forEach((l, i, a) => g.fillText(l, cx, cy + 12 - (a.length - 1) * 19 + i * 38))
  }

  const textW = c.qrUrl ? 700 : S
  // baselines: kicker 1076, title 1134, lines 1176 / 1218 / 1260, footer 1316 (clear of the third line)
  let y = P + S + 56
  g.textAlign = 'left'
  g.fillStyle = ACCENT
  g.font = '600 30px "Inter Variable", Inter, system-ui, sans-serif'
  g.fillText(c.kicker, P, y)
  y += 58
  g.fillStyle = INK
  g.font = '800 60px "Inter Variable", Inter, system-ui, sans-serif'
  g.fillText(fit(g, c.title, textW), P, y)
  g.font = '400 32px "Inter Variable", Inter, system-ui, sans-serif'
  g.fillStyle = MUTED
  for (const line of c.lines.slice(0, 3)) { y += 42; g.fillText(fit(g, line, textW), P, y) }

  if (c.qrUrl) drawQr(g, c.qrUrl, CARD_W - P - 230, P + S + 24, 230)

  g.fillStyle = MUTED
  g.font = '500 26px "Inter Variable", Inter, system-ui, sans-serif'
  drawLogoMark(g, P - 2, CARD_H - 34 - 34, 44, BG)
  g.fillText(fit(g, c.footer, S - 52), P + 52, CARD_H - 34)

  if (c.watermark) {
    g.save()
    g.translate(CARD_W / 2, P + S / 2)
    g.rotate(-Math.PI / 7)
    g.textAlign = 'center'
    g.font = '800 92px "Inter Variable", Inter, system-ui, sans-serif'
    g.fillStyle = 'rgba(255,255,255,0.55)'
    g.strokeStyle = 'rgba(42,33,24,0.25)'
    g.lineWidth = 3
    for (const dy of [-260, 0, 260]) {
      g.fillText('FullBowl preview', 0, dy)
      g.strokeText('FullBowl preview', 0, dy)
    }
    g.restore()
  }
}

function drawQr(g: CanvasRenderingContext2D, text: string, x: number, y: number, size: number) {
  const qr = qrcode(0, 'M')
  qr.addData(text)
  qr.make()
  const n = qr.getModuleCount(), quiet = 2, cell = size / (n + 2 * quiet)
  g.fillStyle = '#fff'
  roundRect(g, x, y, size, size, 16)
  g.fill()
  g.fillStyle = INK
  for (let r = 0; r < n; r++)
    for (let col = 0; col < n; col++)
      if (qr.isDark(r, col)) g.fillRect(x + (col + quiet) * cell, y + (r + quiet) * cell, Math.ceil(cell), Math.ceil(cell))
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  g.beginPath()
  g.moveTo(x + r, y)
  g.arcTo(x + w, y, x + w, y + h, r)
  g.arcTo(x + w, y + h, x, y + h, r)
  g.arcTo(x, y + h, x, y, r)
  g.arcTo(x, y, x + w, y, r)
  g.closePath()
}

/** Shorten with an ellipsis until the text fits `w` px in the current font. */
function fit(g: CanvasRenderingContext2D, s: string, w: number): string {
  if (g.measureText(s).width <= w) return s
  let t = s
  while (t.length > 1 && g.measureText(`${t}…`).width > w) t = t.slice(0, -1)
  return `${t.trimEnd()}…`
}

function wrap(g: CanvasRenderingContext2D, s: string, w: number): string[] {
  const out: string[] = []
  let line = ''
  for (const word of s.split(' ')) {
    const t = line ? `${line} ${word}` : word
    if (line && g.measureText(t).width > w) { out.push(line); line = word } else line = t
  }
  return line ? [...out, line] : out
}

export function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error('could not render the card'))), 'image/png'))
}

export async function download(canvas: HTMLCanvasElement, filename: string): Promise<void> {
  const url = URL.createObjectURL(await canvasBlob(canvas))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
