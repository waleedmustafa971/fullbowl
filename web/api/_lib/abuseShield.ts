// Abuse Shield (M3 v2): decides whether a mission visit looks like a person, from the visitor's requests to our
// server. Two layers, checked in this order:
//  1. Rules specific to our landing page: a browser always fetches the card's page, stylesheet, script and photo;
//     a person rarely opens more than MAX_LINKS_PER_SESSION different share links in one session.
//  2. The bot model trained in notebooks/m3_abuse_shield.py on real labelled traffic (Zenodo 3477932), a generic
//     crawler detector. Features: sessionFeatures.ts (twin of src/fullbowl/session_features.py). Threshold: about
//     1% of that site's human sessions score above it (out of fold).
// web/tests/shield_redteam.test.ts runs both layers on scripted and human patterns and records which layer stops each.
import { predictRaw, sigmoid, type GbmModel } from '../../src/lib/gbm.js'
import modelJson from './abuse_shield.json' with { type: 'json' }
import { FEATURES, SESSION_GAP_S, sessionFeatures, type Req } from './sessionFeatures.js'
import { sql } from './server.js'

const model = modelJson as unknown as GbmModel
export const THRESHOLD = Number((model.meta as { threshold: number }).threshold)
if (model.features.join() !== FEATURES.join()) throw new Error('abuse_shield.json was trained on a different feature spec')

/** null when the session has no page or asset request (a bare beacon): there is nothing to score. */
export function scoreSession(reqs: Req[]): { score: number; features: Record<string, number | null> } | null {
  if (!reqs.some((r) => r.kind !== 'api')) return null
  const x = sessionFeatures(reqs)
  const score = sigmoid(predictRaw(model, x)[0])
  return { score, features: Object.fromEntries(FEATURES.map((f, i) => [f, Number.isNaN(x[i]) ? null : x[i]])) }
}

export const MAX_LINKS_PER_SESSION = 3
export type ShieldReason = 'ok' | 'no_page' | 'no_assets' | 'link_hopping' | 'model'
export interface ShieldResult { reason: ShieldReason; score: number | null; features: Record<string, number | null> | null; links: number }

/** Both layers on one visitor session, for the visit to share card `cardId`. reason 'ok' = looks like a person. */
export function shield(session: Req[], cardId: string): ShieldResult {
  const scored = scoreSession(session)
  const links = new Set(session.filter((r) => r.kind === 'html' && /^\/v\/[^/]+$/.test(r.path)).map((r) => r.path)).size
  const out = (reason: ShieldReason): ShieldResult => ({ reason, score: scored?.score ?? null, features: scored?.features ?? null, links })
  if (!scored) return out('no_page')
  const base = `/v/${cardId}`
  if (![base, `${base}/s.css`, `${base}/a.js`, `${base}/photo.jpg`].every((p) => session.some((r) => r.path === p))) return out('no_assets')
  if (links > MAX_LINKS_PER_SESSION) return out('link_hopping')
  if (scored.score >= THRESHOLD) return out('model')
  return out('ok')
}

/** The visitor's session that contains the visit's page load (at `anchor`, epoch seconds): their logged requests
 *  linked by gaps of at most 30 minutes. Anchored on the page load, not on now, because dwell counts visible time:
 *  a link opened in a background tab may send its beacon much later. Empty if no request precedes the anchor. */
export async function visitSession(visitorHash: string, anchor: number): Promise<Req[]> {
  const rows = (await sql`SELECT extract(epoch FROM ts)::float8 AS ts, method, path, status, kind FROM request_log
      WHERE session_hash = ${visitorHash} AND ts > to_timestamp(${anchor}) - interval '12 hours' ORDER BY ts, id`)
    .map((r) => ({ ts: Number(r.ts), method: r.method as string, path: r.path as string, status: Number(r.status), kind: r.kind as Req['kind'] }))
  let at = -1 // the last request logged up to 2 s after the visit row was created (the page itself)
  for (let i = 0; i < rows.length && rows[i].ts <= anchor + 2; i++) at = i
  if (at < 0) return []
  let lo = at, hi = at
  while (lo > 0 && rows[lo].ts - rows[lo - 1].ts <= SESSION_GAP_S) lo--
  while (hi + 1 < rows.length && rows[hi + 1].ts - rows[hi].ts <= SESSION_GAP_S) hi++
  return rows.slice(lo, hi + 1)
}
