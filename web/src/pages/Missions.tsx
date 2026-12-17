// Missions: supporters share an overlooked pet with a personal link. Every verified human visit to the link
// unlocks the sponsor pool's bounty for that pet (api/v.ts serves the landing page, api/visit.ts verifies it with
// the Abuse Shield). The quiz suggests overlooked pets that fit the visitor.
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { drawCard, download, canvasBlob } from '../lib/card'
import { rm } from '../lib/money'
import { ageLabel, useLedger, usePets, type Pet } from '../lib/pets'

const LINKS_KEY = 'fullbowl.links'
interface LinkStats { id: string; petId: string; petName: string; url: string; credited: number; blocked: number; unverified: number; other: number; unlockedRm: number }

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((res, rej) => {
    const img = new Image()
    img.onload = () => res(img)
    img.onerror = () => rej(new Error('photo did not load'))
    img.src = src
  })
}

export default function Missions() {
  const { pets, error } = usePets()
  const [refresh, setRefresh] = useState(0)
  const ledger = useLedger(refresh)
  const adopted = useMemo(() => new Set(ledger?.adoptedPetIds ?? []), [ledger])
  const open = useMemo(() => (pets ?? []).filter((p) => !adopted.has(p.id) && p.photo)
    .sort((a, b) => b.longStay - a.longStay), [pets, adopted])
  const pool = ledger?.pools.find((p) => p.spentRm + p.bountyRm <= p.budgetRm) ?? null

  const [petId, setPetId] = useState<string>('')
  const pet = open.find((p) => p.id === petId) ?? open[0] ?? null
  const [link, setLink] = useState<{ petId: string; url: string; id: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [mine, setMine] = useState<LinkStats[]>([])
  const canvas = useRef<HTMLCanvasElement>(null)
  const missionsRef = useRef<HTMLElement>(null)

  // the sharer's own links (ids kept on this device) and how each is doing
  useEffect(() => {
    const ids: string[] = JSON.parse(localStorage.getItem(LINKS_KEY) ?? '[]')
    Promise.all(ids.map((id) => fetch(`/api/share?id=${id}`).then((r) => (r.ok ? r.json() : null)).catch(() => null)))
      .then((rows) => setMine(rows.filter(Boolean) as LinkStats[]))
  }, [refresh])

  const activeLink = link && pet && link.petId === pet.id ? link : null
  useEffect(() => {
    if (!pet || !canvas.current) return
    let stop = false
    loadImage(pet.photo!).then((img) => {
      if (stop || !canvas.current) return
      drawCard(canvas.current, {
        image: img, crop: { left: 0, top: 0, size: Math.min(img.naturalWidth, img.naturalHeight) },
        kicker: 'OVERLOOKED · LOOKING FOR A HOME',
        title: pet.name,
        lines: [
          `${Math.round(100 * pet.longStay)}% chance of still waiting after 100 days`,
          `${ageLabel(pet.ageMonths)} · ${pet.breed} · ${pet.state}`,
          activeLink ? `Scan to meet ${pet.name}${pool ? `: your visit unlocks ${rm(pool.bountyRm)}` : ''}` : 'Get your link to add its QR code',
        ],
        qrUrl: activeLink?.url,
        footer: 'FullBowl for PetFinder.my rescue pets · demo in Stripe test mode',
      })
    }).catch(() => setMsg('Could not load the photo for the card.'))
    return () => { stop = true }
  }, [pet, activeLink, pool])

  async function getLink() {
    if (!pet) return
    setBusy(true); setMsg(null)
    try {
      const res = await fetch('/api/share', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ petId: pet.id }) })
      const j = await res.json()
      if (!res.ok) throw new Error(j.error ?? 'Could not create a link')
      setLink({ petId: pet.id, url: j.url, id: j.id })
      const ids: string[] = JSON.parse(localStorage.getItem(LINKS_KEY) ?? '[]')
      if (!ids.includes(j.id)) localStorage.setItem(LINKS_KEY, JSON.stringify([j.id, ...ids].slice(0, 20)))
      setRefresh((n) => n + 1)
    } catch (e) { setMsg((e as Error).message) } finally { setBusy(false) }
  }

  async function share() {
    if (!activeLink || !pet || !canvas.current) return
    const text = `${pet.name} has been overlooked for a long time. Have a look:`
    try {
      const file = new File([await canvasBlob(canvas.current)], `${pet.name}.png`, { type: 'image/png' })
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], text, url: activeLink.url })
      else if (navigator.share) await navigator.share({ text, url: activeLink.url })
      else { await navigator.clipboard.writeText(`${text} ${activeLink.url}`); setMsg('Link copied.') }
    } catch { /* the user closed the share sheet */ }
  }

  async function copy() {
    if (!activeLink) return
    await navigator.clipboard.writeText(activeLink.url)
    setMsg('Link copied.')
  }

  function choose(p: Pet) {
    setPetId(p.id)
    missionsRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  if (error) return <p className="text-red-700">Could not load pets: {error}</p>
  if (!pets) return <p className="text-ink/60">Loading…</p>

  return (
    <article>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Missions</h1>
      <p className="mt-2 max-w-2xl text-ink/70">
        Help overlooked pets get seen. Share a pet with your own link: every <strong>verified human visit</strong>
        {pool ? <> unlocks <strong>{rm(pool.bountyRm)}</strong> for that pet from {pool.brand}</> : ' helps that pet get seen'}.
        Bot traffic earns nothing.
      </p>

      <section ref={missionsRef} className="mt-6 grid gap-6 lg:grid-cols-[1fr_380px]">
        <div className="rounded-2xl bg-white p-6 ring-1 ring-bowl-100">
          <h2 className="text-xl font-semibold">Mission 1 · Share an overlooked pet</h2>
          <label className="mt-3 block text-sm">
            Pet
            <select value={pet?.id ?? ''} onChange={(e) => setPetId(e.target.value)}
              className="mt-1 block w-full max-w-md rounded-lg border border-bowl-200 bg-white px-3 py-2">
              {open.map((p) => (
                <option key={p.id} value={p.id}>{p.name} · {p.type} · {Math.round(100 * p.longStay)}% chance of a long wait</option>
              ))}
            </select>
          </label>
          {pet && <p className="mt-2 text-sm text-ink/60">Sorted by the Need Engine: the pets most likely to wait longest come first. <Link to={`/pet/${pet.id}`} className="underline">See {pet.name}'s page</Link></p>}

          {!activeLink ? (
            <button onClick={getLink} disabled={busy || !pet} className="mt-4 rounded-lg bg-bowl-600 px-4 py-2 text-white disabled:opacity-50">
              {busy ? 'Creating…' : 'Get my share link'}
            </button>
          ) : (
            <div className="mt-4">
              <p className="break-all rounded-lg bg-bowl-50 px-3 py-2 font-mono text-sm">{activeLink.url}</p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button onClick={share} className="rounded-lg bg-bowl-600 px-4 py-2 text-white">Share</button>
                <button onClick={copy} className="rounded-lg px-4 py-2 ring-1 ring-bowl-200">Copy link</button>
                <button onClick={() => canvas.current && download(canvas.current, `${pet!.name}-fullbowl.png`)} className="rounded-lg px-4 py-2 ring-1 ring-bowl-200">Download card</button>
              </div>
            </div>
          )}
          {msg && <p className="mt-2 text-sm text-ink/70" role="status">{msg}</p>}

          <h3 className="mt-6 font-semibold">How a visit is verified</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink/70">
            <li>The visit counts only if the page stays open and visible for 5 seconds; a script in the page reports it with a one-time token.</li>
            <li>The visitor's browser must load the page normally, and opening many share links in a row counts as a bot. A bot model trained on real web traffic checks the visit too. <Link to="/models" className="underline">How it was tested</Link></li>
            <li>Your own visits, repeat visits and visits beyond the daily limits do not count.</li>
            <li>Bounties are held for 7 days before they are released to the rescuer, so fraud can be clawed back.</li>
          </ul>

          {mine.length > 0 && (
            <>
              <h3 className="mt-6 flex items-center gap-3 font-semibold">Your links
                <button onClick={() => setRefresh((n) => n + 1)} className="text-sm font-normal underline">Refresh</button></h3>
              <table className="mt-2 w-full text-sm">
                <thead><tr className="text-left text-ink/50"><th className="py-1">Pet</th><th className="text-right">Verified</th><th className="text-right">Blocked</th><th className="text-right">Unlocked</th></tr></thead>
                <tbody>{mine.map((l) => (
                  <tr key={l.id} className="border-t border-bowl-100">
                    <td className="py-1.5"><Link to={`/pet/${l.petId}`} className="underline">{l.petName}</Link></td>
                    <td className="text-right tabular-nums">{l.credited}</td>
                    <td className="text-right tabular-nums">{l.blocked}</td>
                    <td className="text-right tabular-nums">{rm(l.unlockedRm)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </>
          )}
        </div>
        <div><canvas ref={canvas} className="w-full rounded-2xl shadow-sm ring-1 ring-bowl-100" aria-label="Share card preview" /></div>
      </section>

      <Quiz pets={open} onChoose={choose} />
    </article>
  )
}

function Quiz({ pets, onChoose }: { pets: Pet[]; onChoose: (p: Pet) => void }) {
  const [type, setType] = useState<'cat' | 'dog' | 'any'>('any')
  const [age, setAge] = useState<'young' | 'adult' | 'any'>('any')
  const [state, setState] = useState('any')
  const [done, setDone] = useState(false)
  const states = useMemo(() => [...new Set(pets.map((p) => p.state))].sort(), [pets])

  const results = useMemo(() => {
    const fits = (p: Pet, strictState: boolean) =>
      (type === 'any' || p.type === type) &&
      (age === 'any' || (age === 'young' ? p.ageMonths <= 12 : p.ageMonths > 12)) &&
      (!strictState || state === 'any' || p.state === state)
    let r = pets.filter((p) => fits(p, true))
    const relaxed = r.length < 3 && state !== 'any'
    if (relaxed) r = [...r, ...pets.filter((p) => fits(p, false) && !r.includes(p))]
    return { pets: r.slice(0, 3), relaxed } // pets are already sorted: most overlooked first
  }, [pets, type, age, state])

  const opt = (cur: string, val: string, label: string, set: (v: never) => void) => (
    <button key={val} onClick={() => { set(val as never); setDone(false) }}
      className={`rounded-full px-3 py-1.5 text-sm ring-1 ${cur === val ? 'bg-bowl-600 text-white ring-bowl-600' : 'ring-bowl-200'}`}>{label}</button>
  )

  return (
    <section className="mt-8 rounded-2xl bg-white p-6 ring-1 ring-bowl-100">
      <h2 className="text-xl font-semibold">Mission 2 · Which overlooked pet fits you?</h2>
      <div className="mt-4 space-y-4">
        <div><p className="text-sm font-medium">Cat or dog?</p><div className="mt-1.5 flex flex-wrap gap-2">
          {opt(type, 'cat', 'Cat', setType)}{opt(type, 'dog', 'Dog', setType)}{opt(type, 'any', 'Either', setType)}</div></div>
        <div><p className="text-sm font-medium">Age?</p><div className="mt-1.5 flex flex-wrap gap-2">
          {opt(age, 'young', 'Up to 1 year', setAge)}{opt(age, 'adult', 'Older than 1 year', setAge)}{opt(age, 'any', 'Any age', setAge)}</div></div>
        <label className="block text-sm font-medium">Where are you?
          <select value={state} onChange={(e) => { setState(e.target.value); setDone(false) }}
            className="mt-1.5 block w-full max-w-xs rounded-lg border border-bowl-200 bg-white px-3 py-2 font-normal">
            <option value="any">Anywhere in Malaysia</option>
            {states.map((s) => <option key={s} value={s}>{s}</option>)}
          </select></label>
        <button onClick={() => setDone(true)} className="rounded-lg bg-bowl-600 px-4 py-2 text-white">Show my matches</button>
      </div>
      {done && (
        results.pets.length === 0 ? <p className="mt-4 text-ink/70">No pet matches all of that right now. Try "Either" or "Any age".</p> : (
          <>
            <p className="mt-5 text-sm text-ink/60">
              The most overlooked pets that fit{results.relaxed ? ' (we added pets from other states: fewer than 3 matched yours)' : ''}:
            </p>
            <ul className="mt-3 grid gap-4 sm:grid-cols-3">
              {results.pets.map((p) => (
                <li key={p.id} className="overflow-hidden rounded-xl ring-1 ring-bowl-100">
                  <img src={p.photo!} alt={p.name} className="aspect-square w-full object-cover" />
                  <div className="p-3 text-sm">
                    <p className="font-semibold">{p.name}</p>
                    <p className="text-ink/60">{ageLabel(p.ageMonths)} · {p.state}</p>
                    <p className="mt-1 text-red-800">{Math.round(100 * p.longStay)}% chance of a long wait</p>
                    <div className="mt-2 flex gap-3">
                      <Link to={`/pet/${p.id}`} className="underline">Meet</Link>
                      <button onClick={() => onChoose(p)} className="underline">Share {p.name}</button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )
      )}
    </section>
  )
}
