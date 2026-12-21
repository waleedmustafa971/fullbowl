// Pawtrait Studio: a pet owner's photos are scored on the device by the appeal model (DINOv2-small + linear head),
// the best cover is picked, the best framing of it is searched, and a share card is drawn. Photos never leave
// the browser. The watermark-free full-resolution card is a pay-what-you-want unlock (Stripe test mode), split
// half to the most overlooked pet and half to PetFinder.my.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { drawCard, download, type CardSpec } from '../lib/card'
import { KENNEL_TIP } from '../lib/listingTips'
import { canRunPhotoModel, embedCrop, loadPhotoModels, modelErrorMessage, photoModelNotice, scorePhoto, type PhotoModels } from '../lib/models'
import { framingCount, framings } from '../lib/framing'
import { centerCrop, decode, type Crop } from '../lib/preprocess'

const MAX_PHOTOS = 8
const UNLOCK_KEY = 'fullbowl.studioUnlock'

interface Photo {
  key: number; name: string; url: string; bmp: ImageBitmap | null
  appeal?: number; pct?: number; error?: string
}
interface Framing { crop: Crop; appeal: number; pct: number }
interface Evidence { pairwise: number; nPhotos: number }

const topPct = (pct: number) => Math.max(1, 100 - pct)

export default function Studio() {
  const [models, setModels] = useState<PhotoModels | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [photos, setPhotos] = useState<Photo[]>([])
  const [busy, setBusy] = useState(false)
  const [framing, setFraming] = useState<{ photoKey: number; tried: number; best: Framing; base: Framing } | null>(null)
  const [msPerPhoto, setMsPerPhoto] = useState<number | null>(null) // measured on this device, sizes the framing search
  const [useBestFraming, setUseBestFraming] = useState(true)
  const [name, setName] = useState('')
  const [showScore, setShowScore] = useState<boolean | null>(null) // null = default: show only if better than half
  const [ev, setEv] = useState<Evidence | null>(null)
  const [unlocked, setUnlocked] = useState(false)
  const [pay, setPay] = useState<{ amount: number; state: 'idle' | 'opening' | 'waiting' | 'error'; msg?: string; url?: string }>({ amount: 5, state: 'idle' })
  const keyRef = useRef(0)
  const preview = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    fetch('/models/evidence.json', { cache: 'no-cache' }).then((r) => r.json()).then((e) => {
      const deployed = e.appeal.bakeoff.find((r: { model: string }) => r.model.endsWith('(deployed)'))
      setEv({ pairwise: deployed.pairwise_acc, nPhotos: e.transfer.n })
    }).catch(() => setEv(null))
    // A paid unlock from an earlier visit stays valid: confirm it with Stripe (server-side) again.
    const sid = localStorage.getItem(UNLOCK_KEY)
    if (sid) fetch(`/api/verify?session_id=${encodeURIComponent(sid)}`).then((r) => r.json())
      .then((j) => (j.status === 'paid' && j.mode === 'studio' ? setUnlocked(true) : localStorage.removeItem(UNLOCK_KEY))).catch(() => {})
  }, [])

  // free decoded images and object URLs when leaving the page
  const photosRef = useRef(photos)
  useEffect(() => { photosRef.current = photos }, [photos])
  useEffect(() => () => photosRef.current.forEach((p) => { p.bmp?.close(); URL.revokeObjectURL(p.url) }), [])

  const scored = photos.filter((p) => p.pct !== undefined)
  const best = useMemo(() => scored.reduce<Photo | null>((a, p) => (!a || p.appeal! > a.appeal! ? p : a), null), [scored])

  async function getModels(): Promise<PhotoModels> {
    if (models) return models
    const m = await loadPhotoModels(setStatus)
    setModels(m)
    return m
  }

  async function addFiles(files: FileList | null) {
    if (!files?.length) return
    const room = MAX_PHOTOS - photos.length
    const list = Array.from(files).slice(0, room)
    const added: Photo[] = list.map((f) => ({ key: ++keyRef.current, name: f.name, url: URL.createObjectURL(f), bmp: null }))
    setPhotos((ps) => [...ps, ...added])
    setFraming(null)
    setBusy(true)
    try {
      const m = await getModels()
      for (let i = 0; i < list.length; i++) {
        setStatus(`Scoring photo ${i + 1} of ${list.length} on your device…`)
        let patch: Partial<Photo>
        try {
          const bmp = await decode(list[i])
          const t0 = performance.now()
          const s = scorePhoto(m, await embedCrop(m, bmp, centerCrop(bmp.width, bmp.height)))
          setMsPerPhoto(performance.now() - t0)
          patch = { bmp, appeal: s.appeal, pct: s.appealPct }
        } catch {
          patch = { error: 'This browser could not read the file. Try a JPEG or PNG.' }
        }
        setPhotos((ps) => ps.map((p) => (p.key === added[i].key ? { ...p, ...patch } : p)))
      }
      setStatus(null)
    } catch {
      setStatus(modelErrorMessage('photo'))
      const failed = new Set(added.map((a) => a.key))
      setPhotos((ps) => ps.map((p) => (failed.has(p.key) && p.pct === undefined ? { ...p, error: 'Not scored: the model did not load.' } : p)))
    } finally {
      setBusy(false)
    }
  }

  function remove(key: number) {
    setPhotos((ps) => {
      const p = ps.find((x) => x.key === key)
      p?.bmp?.close(); if (p) URL.revokeObjectURL(p.url)
      return ps.filter((x) => x.key !== key)
    })
    if (framing?.photoKey === key) setFraming(null)
  }

  async function findFraming() {
    if (!best?.bmp || !models) return
    setBusy(true)
    const all = framings(best.bmp.width, best.bmp.height)
    const crops = all.slice(0, framingCount(msPerPhoto, all.length))
    const res: Framing[] = []
    for (let i = 0; i < crops.length; i++) {
      setStatus(`Trying framing ${i + 1} of ${crops.length}…`)
      const s = scorePhoto(models, await embedCrop(models, best.bmp, crops[i]))
      res.push({ crop: crops[i], appeal: s.appeal, pct: s.appealPct })
    }
    const top = res.reduce((a, r) => (r.appeal > a.appeal ? r : a))
    setFraming({ photoKey: best.key, tried: res.length, best: top, base: res[0] })
    setUseBestFraming(true)
    setStatus(null)
    setBusy(false)
  }

  const card: CardSpec | null = useMemo(() => {
    if (!best?.bmp) return null
    const f = framing && framing.photoKey === best.key && useBestFraming ? framing.best : null
    const pct = f ? f.pct : best.pct!
    const score = showScore ?? pct >= 50
    return {
      image: best.bmp,
      crop: f ? f.crop : centerCrop(best.bmp.width, best.bmp.height),
      kicker: score ? 'PAWTRAIT SCORE' : 'PAWTRAIT',
      title: name.trim() || 'My pet',
      lines: score
        ? [`Photo appeal: better than ${pct}% of rescue-listing photos`, 'Scored on my own device by FullBowl. The photo never left it.']
        : ['Picked as my best photo by FullBowl\'s appeal model,', 'on my own device. The photo never left it.'],
      badge: score && pct >= 50 ? `Top ${topPct(pct)}%` : undefined,
      footer: 'FullBowl Pawtrait Studio · every unlock helps an overlooked rescue pet',
    }
  }, [best, framing, useBestFraming, name, showScore])
  const cardPct = best?.bmp ? (framing && framing.photoKey === best.key && useBestFraming ? framing.best.pct : best.pct!) : 0

  useEffect(() => {
    if (card && preview.current) drawCard(preview.current, { ...card, watermark: !unlocked }, 1)
  }, [card, unlocked])

  async function startUnlock() {
    // Open the tab synchronously (inside the click) so pop-up blockers allow it, then point it at Stripe.
    const tab = window.open('', '_blank')
    setPay((p) => ({ ...p, state: 'opening', msg: undefined }))
    try {
      const res = await fetch('/api/checkout', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'studio', amountRm: pay.amount }),
      })
      const j = await res.json()
      if (!res.ok || !j.url) throw new Error(j.error ?? 'Could not open checkout')
      if (tab) tab.location.href = j.url
      setPay((p) => ({ ...p, state: 'waiting', url: tab ? undefined : j.url }))
      const started = Date.now()
      const poll = async () => {
        const v = await fetch(`/api/verify?session_id=${encodeURIComponent(j.sessionId)}`).then((r) => r.json()).catch(() => null)
        if (v?.status === 'paid') {
          localStorage.setItem(UNLOCK_KEY, j.sessionId)
          setUnlocked(true)
          setPay((p) => ({ ...p, state: 'idle' }))
        } else if (Date.now() - started < 30 * 60_000) setTimeout(poll, 3000)
        else setPay((p) => ({ ...p, state: 'error', msg: 'Checkout timed out. Nothing was charged.' }))
      }
      setTimeout(poll, 3000)
    } catch (e) {
      tab?.close()
      setPay((p) => ({ ...p, state: 'error', msg: (e as Error).message }))
    }
  }

  async function save(full: boolean) {
    if (!card) return
    const c = document.createElement('canvas')
    drawCard(c, { ...card, watermark: !full }, full ? 2 : 1)
    const base = (name.trim() || 'my-pet').replace(/[^\w-]+/g, '-').toLowerCase()
    await download(c, `${base}-pawtrait${full ? '' : '-preview'}.png`)
  }

  const amountOk = Number.isInteger(pay.amount) && pay.amount >= 2 && pay.amount <= 100
  const gain = framing ? framing.best.pct - framing.base.pct : 0

  return (
    <article>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Pawtrait Studio</h1>
      <p className="mt-2 max-w-2xl text-ink/70">
        Add up to {MAX_PHOTOS} photos of your pet. The appeal model scores each one <strong>on this device</strong> (nothing is
        uploaded), picks the best cover, finds its best framing and makes a share card.
      </p>
      <p className="mt-2 max-w-2xl text-sm text-ink/60">
        Photo tip: {KENNEL_TIP.text} ({KENNEL_TIP.source}; an association, not a proven cause.)
      </p>

      <section className="mt-6 rounded-2xl bg-white p-6 ring-1 ring-bowl-100">
        <div className="flex flex-wrap items-center gap-3">
          <label className={`cursor-pointer rounded-lg bg-bowl-600 px-4 py-2 text-white ${busy || photos.length >= MAX_PHOTOS ? 'pointer-events-none opacity-50' : ''}`}>
            {photos.length ? 'Add more photos' : 'Choose photos'}
            <input type="file" accept="image/*" multiple className="sr-only" disabled={busy || photos.length >= MAX_PHOTOS}
              onChange={(e) => { addFiles(e.target.files); e.target.value = '' }} />
          </label>
          <span className="text-sm text-ink/60">{photos.length}/{MAX_PHOTOS} photos</span>
          {!photos.length && !status && <span className="w-full text-xs text-ink/55">{canRunPhotoModel()
            ? photoModelNotice()
            : modelErrorMessage('photo')}</span>}
          {status && <span className="text-sm text-ink/70" role="status">{status}</span>}
        </div>

        {photos.length > 0 && (
          <ul className="mt-5 grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[...photos].sort((a, b) => (b.appeal ?? -1e9) - (a.appeal ?? -1e9)).map((p) => (
              <li key={p.key} className={`relative overflow-hidden rounded-xl ring-2 ${p.key === best?.key ? 'ring-bowl-500' : 'ring-transparent'}`}>
                <img src={p.url} alt={p.name} className="aspect-square w-full object-cover" />
                <div className="bg-white px-2 py-1.5 text-xs">
                  {p.error ? <span className="text-red-700">{p.error}</span>
                    : p.pct === undefined ? <span className="text-ink/50">Scoring…</span>
                    : <><strong>{p.key === best?.key ? 'Best cover · ' : ''}better than {p.pct}%</strong>
                        <span className="text-ink/60"> of listing photos</span></>}
                </div>
                <button onClick={() => remove(p.key)} disabled={busy} aria-label={`Remove ${p.name}`}
                  className="absolute right-1.5 top-1.5 rounded-full bg-white/90 px-2 text-sm leading-6 shadow disabled:opacity-40">×</button>
              </li>
            ))}
          </ul>
        )}
        {ev && scored.length > 1 && (
          <p className="mt-3 text-xs text-ink/60">
            Picking the better of two photos is validated: on held-out PetFinder.my photos the model agrees with real
            engagement {(100 * ev.pairwise).toFixed(0)}% of the time when the two photos clearly differ.
          </p>
        )}
      </section>

      {best?.bmp && (
        <section className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
          <div className="rounded-2xl bg-white p-6 ring-1 ring-bowl-100">
            <h2 className="text-xl font-semibold">Best framing</h2>
            {!framing || framing.photoKey !== best.key ? (
              <>
                <p className="mt-2 text-sm text-ink/70">{(() => {
                  const n = framingCount(msPerPhoto, framings(best.bmp.width, best.bmp.height).length)
                  const secs = msPerPhoto ? Math.max(1, Math.round((n * msPerPhoto) / 1000)) : null
                  return `Try ${n} square crops of your best photo${secs ? ` (about ${secs} s on this device)` : ''} and keep the one the model likes most.`
                })()}</p>
                <button onClick={findFraming} disabled={busy} className="mt-3 rounded-lg px-4 py-2 ring-1 ring-bowl-200 disabled:opacity-50">
                  Find the best framing
                </button>
              </>
            ) : (
              <>
                <p className="mt-2 text-sm">
                  Tried {framing.tried} framings. {gain >= 3
                    ? <>The best one raises the photo from better than <strong>{framing.base.pct}%</strong> to better than <strong>{framing.best.pct}%</strong> of listing photos.</>
                    : <>Your current framing is already as good as the best one tried.</>}
                </p>
                {gain >= 3 && (
                  <label className="mt-2 flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={useBestFraming} onChange={(e) => setUseBestFraming(e.target.checked)} />
                    Use the suggested framing on the card
                  </label>
                )}
                <p className="mt-2 text-xs text-ink/60">
                  Framing suggestions apply the same model to crops of one photo. Unlike choosing between photos, this
                  is not separately validated, so treat it as a suggestion.
                </p>
              </>
            )}

            <h2 className="mt-6 text-xl font-semibold">Your card</h2>
            <label className="mt-2 block text-sm">
              Pet's name
              <input value={name} maxLength={30} onChange={(e) => setName(e.target.value)} placeholder="e.g. Milo"
                className="mt-1 block w-full max-w-xs rounded-lg border border-bowl-200 px-3 py-2" />
            </label>
            <label className="mt-3 flex items-center gap-2 text-sm">
              <input type="checkbox" checked={showScore ?? cardPct >= 50} onChange={(e) => setShowScore(e.target.checked)} />
              Show the appeal score on the card
            </label>
            <div className="mt-4 flex flex-wrap gap-3">
              <button onClick={() => save(false)} className="rounded-lg px-4 py-2 ring-1 ring-bowl-200">Download preview (free)</button>
              {unlocked && <button onClick={() => save(true)} className="rounded-lg bg-bowl-600 px-4 py-2 text-white">Download full resolution</button>}
            </div>

            {!unlocked && (
              <div className="mt-6 rounded-xl bg-bowl-50 p-4">
                <h3 className="font-semibold">Unlock the full-resolution card, pay what you want</h3>
                <p className="mt-1 text-sm text-ink/70">
                  2160 × 2700 px without the watermark. Half of what you pay goes to the most overlooked pet in our
                  catalogue, half keeps PetFinder.my running.
                </p>
                <div className="mt-3 flex flex-wrap items-center gap-3">
                  <label className="text-sm">RM <input type="number" min={2} max={100} step={1} value={pay.amount}
                    onChange={(e) => setPay((p) => ({ ...p, amount: Number(e.target.value) }))}
                    className="ml-1 w-20 rounded-lg border border-bowl-200 px-2 py-1.5" /></label>
                  <button onClick={startUnlock} disabled={!amountOk || pay.state === 'opening' || pay.state === 'waiting'}
                    className="rounded-lg bg-bowl-600 px-4 py-2 text-white disabled:opacity-50">
                    {pay.state === 'opening' ? 'Opening checkout…' : pay.state === 'waiting' ? 'Waiting for payment…' : amountOk ? `Unlock for RM ${pay.amount}` : 'Enter RM 2–100'}
                  </button>
                </div>
                {pay.state === 'waiting' && (
                  <p className="mt-2 text-sm text-ink/70" role="status">
                    Complete the payment in the new tab; this page unlocks by itself. {pay.url && <a href={pay.url} target="_blank" rel="noreferrer" className="underline">Open checkout</a>}
                  </p>
                )}
                {pay.state === 'error' && <p className="mt-2 text-sm text-red-700" role="alert">{pay.msg}</p>}
                <p className="mt-2 text-xs text-ink/50">Stripe test mode: use card 4242 4242 4242 4242. No real money moves.</p>
              </div>
            )}
            {unlocked && <p className="mt-4 text-sm text-green-800">Unlocked. Thank you for helping an overlooked pet!</p>}
            <p className="mt-6 text-sm text-ink/70">
              Listing a rescue pet? Use your best photo as the cover on <Link to="/list" className="underline">Preview a listing</Link>,
              and share a listed pet's free mission card from <Link to="/missions" className="underline">Missions</Link>.
            </p>
          </div>
          <div>
            <canvas ref={preview} className="w-full rounded-2xl shadow-sm ring-1 ring-bowl-100" aria-label="Card preview" />
          </div>
        </section>
      )}
    </article>
  )
}
