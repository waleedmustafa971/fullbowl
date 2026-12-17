// Mission landing page: GET /v/<card> (and its stylesheet, script and photo; see vercel.json rewrites).
// Everything the page needs is served here, so every request a visitor makes is in the request log that the
// Abuse Shield scores, the same kinds of requests (html, css, js, image, api) it was trained on.
// The page embeds a one-time token; only its script, after the page has been visible for 5 seconds, sends the
// token to /api/visit, which decides whether the visit unlocks the sponsor's bounty.
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CARD_ID, DWELL_MS, logRequest, originOf, RM, safe, sql, visitorHash, type RequestKind } from './_lib/server.js'
import { logoMarkSvg } from '../src/lib/brand.js'

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

// Logged before responding: on serverless, work left running after the response may be dropped, and the visit
// beacon's bot check must see this request (logRequest never throws).
async function respond(req: Request, path: string, kind: RequestKind, status: number, body: string | Uint8Array, type: string): Promise<Response> {
  const bytes = typeof body === 'string' ? Buffer.byteLength(body) : body.byteLength
  await logRequest(req, { path, status, kind, bytes })
  return new Response(body as BodyInit, {
    status,
    headers: { 'content-type': type, 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'same-origin' },
  })
}

const CSS = `*{box-sizing:border-box}body{margin:0;font:16px/1.5 Inter,system-ui,-apple-system,"Segoe UI",sans-serif;background:#fff8ef;color:#2a2118}
main{max-width:520px;margin:0 auto;padding:24px 16px}img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:20px;background:#feeed6}
h1{font-size:30px;margin:18px 0 4px}.risk{color:#a9510f;font-weight:600;margin:0}.muted{color:rgba(42,33,24,.65);font-size:14px}
#status{margin:18px 0;padding:12px 14px;border-radius:12px;background:#feeed6}.btn{display:block;text-align:center;background:#d46d10;color:#fff;
text-decoration:none;font-weight:600;padding:14px;border-radius:12px}footer{margin-top:24px}
.brand{display:inline-flex;align-items:center;gap:8px;margin:0 0 16px;color:#2a2118;text-decoration:none;font-weight:800;font-size:21px;letter-spacing:-.03em}.brand b{color:#d46d10}`

const JS = `(()=>{const s=document.currentScript,t=s.dataset.t,out=document.getElementById('status');if(!t)return;
let seen=0,last=document.visibilityState==='visible'?performance.now():null,done=false;
document.addEventListener('visibilitychange',()=>{const n=performance.now();if(document.visibilityState==='visible')last=n;else{if(last!==null)seen+=n-last;last=null}});
const iv=setInterval(()=>{if(done)return;const n=performance.now();if(last!==null){seen+=n-last;last=n}if(seen>=${DWELL_MS})send()},250);
async function send(){done=true;clearInterval(iv);try{const r=await fetch('/api/visit',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({t})});
const j=await r.json();out.textContent=j.message||'Thanks for visiting!'}catch(e){out.textContent='We could not check this visit. Thanks for visiting anyway!'}}})()`

export const GET = safe(async (req: Request) => {
  const q = new URL(req.url).searchParams
  const id = q.get('id') ?? ''
  const asset = q.get('a')
  const base = `/v/${id.slice(0, 20)}`
  if (!CARD_ID.test(id)) {
    return respond(req, base + (asset ? `/${asset}` : ''), asset ? 'other' : 'html', 404, 'Not found', 'text/plain; charset=utf-8')
  }
  if (asset === 'css') return respond(req, `${base}/s.css`, 'css', 200, CSS, 'text/css; charset=utf-8')
  if (asset === 'js') return respond(req, `${base}/a.js`, 'js', 200, JS, 'text/javascript; charset=utf-8')

  const [card] = await sql`SELECT c.id, c.pet_id, p.name, p.long_stay, p.goal_sen, p.adopted_at, p.listed
    FROM share_cards c JOIN pets p ON p.id = c.pet_id WHERE c.id = ${id}`
  if (asset === 'img') {
    if (!card) return respond(req, `${base}/photo.jpg`, 'image', 404, 'Not found', 'text/plain; charset=utf-8')
    try {
      const img = await readFile(join(process.cwd(), 'public', 'demo', 'pets', `${card.pet_id}.jpg`))
      return respond(req, `${base}/photo.jpg`, 'image', 200, new Uint8Array(img), 'image/jpeg')
    } catch {
      return respond(req, `${base}/photo.jpg`, 'image', 404, 'Not found', 'text/plain; charset=utf-8')
    }
  }
  if (asset) return respond(req, `${base}/${asset.slice(0, 20)}`, 'other', 404, 'Not found', 'text/plain; charset=utf-8')
  if (!card) return respond(req, base, 'html', 404, page('Link not found', '<h1>This link does not exist</h1><p><a href="/">See overlooked pets</a></p>'), 'text/html; charset=utf-8')

  const name = esc(card.name as string)
  if (card.adopted_at || !card.listed) {
    return respond(req, base, 'html', 200, page(`${name} found a home`, `<h1>Good news: ${name} has been adopted!</h1>
      <p>Other pets are still waiting for someone to notice them.</p><p><a class="btn" href="/">See overlooked pets</a></p>`, `${base}/s.css`), 'text/html; charset=utf-8')
  }

  // One visit row per visitor and link: a reload reuses its token, so a person who reloads is not lost.
  const vh = visitorHash(req)
  const token = randomBytes(16).toString('hex')
  await sql`INSERT INTO visits (card_id, visitor_hash, verdict, token) VALUES (${id}, ${vh}, 'pending', ${token})
    ON CONFLICT (card_id, visitor_hash) DO NOTHING`
  const [visit] = await sql`SELECT token FROM visits WHERE card_id = ${id} AND visitor_hash = ${vh}`
  const [pool] = await sql`SELECT brand, bounty_sen FROM match_pools
    WHERE active AND bounty_budget_sen - bounty_spent_sen >= bounty_sen ORDER BY id LIMIT 1`
  const [raised] = await sql`SELECT
      (SELECT COALESCE(SUM(amount_sen + match_sen), 0) FROM donations WHERE pet_id = ${card.pet_id} AND status = 'paid')
    + (SELECT COALESCE(SUM(v.credited_sen), 0) FROM visits v JOIN share_cards c ON c.id = v.card_id WHERE c.pet_id = ${card.pet_id})
      AS sen`

  const offer = pool
    ? `Stay a few seconds: your visit unlocks <strong>RM ${RM(pool.bounty_sen).toFixed(2)}</strong> for ${name} from ${esc(pool.brand)}.`
    : `Thanks for visiting ${name}.`
  const body = `<img src="${base}/photo.jpg" alt="${name}">
    <h1>Meet ${name}</h1>
    <p class="risk">${Math.round(100 * card.long_stay)}% chance of still waiting after 100 days</p>
    <p class="muted">Estimated by FullBowl's Need Engine from listings like ${name}'s. Care goal RM ${RM(card.goal_sen)}, RM ${RM(Number(raised.sen)).toLocaleString('en-MY')} raised so far.</p>
    <p id="status" role="status">${offer}</p>
    <a class="btn" href="/pet/${esc(card.pet_id)}">Help fill ${name}'s bowl</a>
    <footer class="muted">FullBowl, a demo for PetFinder.my rescue pets. Stripe test mode: no real money moves.</footer>
    ${process.env.VERCEL ? '<script type="module" src="/assets/botid-landing.js"></script>' : ''}
    <script src="${base}/a.js" data-t="${visit.token}" defer></script>`
  // Link previews (WhatsApp, Telegram, X…) show the pet's photo and the risk line.
  const og = { title: `Meet ${name}`, description: `${Math.round(100 * card.long_stay)}% chance of still waiting after 100 days. A visit helps ${name} get seen.`,
    image: `${originOf(req)}${base}/photo.jpg` }
  return respond(req, base, 'html', 200, page(`Meet ${name}`, body, `${base}/s.css`, og), 'text/html; charset=utf-8')
})

// `title` and `og` values are already HTML-escaped by the caller.
function page(title: string, body: string, css?: string, og?: { title: string; description: string; image: string }): string {
  const meta = og ? `<meta property="og:type" content="website"><meta property="og:site_name" content="FullBowl">
<meta property="og:title" content="${og.title}"><meta property="og:description" content="${og.description}"><meta property="og:image" content="${og.image}">
<meta name="twitter:card" content="summary_large_image"><meta name="description" content="${og.description}">` : ''
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>${title} · FullBowl</title><meta name="theme-color" content="#fff8ef">
<link rel="icon" type="image/svg+xml" href="/favicon.svg"><link rel="apple-touch-icon" href="/apple-touch-icon.png">${meta}
${css ? `<link rel="stylesheet" href="${css}">` : ''}</head>
<body><main><a class="brand" href="/" aria-label="FullBowl home">${logoMarkSvg('#fff8ef', 32)}<span>Full<b>Bowl</b></span></a>${body}</main></body></html>`
}
