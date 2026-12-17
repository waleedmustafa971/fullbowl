// FullBowl session features (spec v2): the TypeScript twin of src/fullbowl/session_features.py, which the
// Abuse Shield was trained on. Same definitions, same operation order; web/tests/session_parity.test.ts checks
// that both give identical values on real sessions. Read the Python module's docstring for the spec.

export const FEATURES = [
  'n_requests', 'duration_s', 'gap_mean_s', 'gap_std_s', 'max_in_10s', 'html_per_min',
  'share_html', 'share_image', 'share_css', 'share_js', 'share_other',
  'assets_per_html', 'share_2xx', 'share_3xx', 'share_4xx', 'share_5xx',
  'share_get', 'share_post', 'share_head', 'share_other_method', 'share_repeated',
] as const
const KINDS = ['html', 'image', 'css', 'js', 'other'] as const // kinds described; 'api' requests are dropped (spec v2)
export type Kind = (typeof KINDS)[number] | 'api'
export const SESSION_GAP_S = 30 * 60

export interface Req { ts: number; method: string; path: string; status: number; kind: Kind }

export function sessionFeatures(reqs: Req[]): number[] {
  const rs = reqs.filter((r) => r.kind !== 'api').sort((a, b) => a.ts - b.ts)
  const n = rs.length
  if (n === 0) throw new Error('no page or asset requests')
  const ts = rs.map((r) => Math.floor(r.ts))
  const dur = ts[n - 1] - ts[0]
  const gaps: number[] = []
  for (let i = 1; i < n; i++) gaps.push(ts[i] - ts[i - 1])
  let gm = NaN, gs = NaN
  if (gaps.length) {
    let s = 0
    for (const g of gaps) s += g
    gm = s / gaps.length
    let v = 0
    for (const g of gaps) v += (g - gm) ** 2
    gs = Math.sqrt(v / gaps.length)
  }
  let burst = 0
  for (let i = 0, j = 0; i < n; i++) {
    while (ts[i] - ts[j] >= 10) j++
    burst = Math.max(burst, i - j + 1)
  }
  const kinds: Record<(typeof KINDS)[number], number> = { html: 0, image: 0, css: 0, js: 0, other: 0 }
  for (const r of rs) kinds[r.kind as (typeof KINDS)[number]]++
  const st = rs.map((r) => Math.floor(r.status / 100))
  const meth = rs.map((r) => r.method.toUpperCase())
  const seen = new Set<string>()
  let rep = 0
  rs.forEach((r, i) => {
    const key = `${meth[i]} ${r.path}`
    if (seen.has(key)) rep++
    seen.add(key)
  })
  const count = <T>(a: T[], f: (x: T) => boolean) => a.reduce((c, x) => c + (f(x) ? 1 : 0), 0)
  const html = kinds.html
  return [
    n, dur, gm, gs, burst, html / (dur / 60 + 1),
    ...KINDS.map((k) => kinds[k] / n),
    html ? (kinds.image + kinds.css + kinds.js) / html : NaN,
    ...[2, 3, 4, 5].map((c) => count(st, (s) => s === c) / n),
    count(meth, (m) => m === 'GET') / n, count(meth, (m) => m === 'POST') / n, count(meth, (m) => m === 'HEAD') / n,
    count(meth, (m) => m !== 'GET' && m !== 'POST' && m !== 'HEAD') / n,
    rep / n,
  ]
}
