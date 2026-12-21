import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import ProgressBar from '../components/ProgressBar'
import { careGoal, type CareCosts } from '../lib/careCost'
import type { GbmModel } from '../lib/gbm'
import { canRunPhotoModel, embedPhoto, loadNeed, loadPhotoModels, modelErrorMessage, needProba, photoModelNotice, scorePhoto,
  type Listing, type PhotoScores } from '../lib/models'
import { riskBand } from '../lib/pets'
import { listingTips } from '../lib/listingTips'

interface Labels { breeds: { dog: [number, string][]; cat: [number, string][] }; colors: [number, string][]; states: [number, string][] }
const SPEED = ['Same day', '1–7 days', '8–30 days', '31–90 days', '100+ days']

const START: Listing = {
  Type: 1, Age: 24, Breed1: 307, Breed2: 0, Gender: 2, Color1: 2, Color2: 7, Color3: 0, MaturitySize: 2, FurLength: 1,
  Vaccinated: 2, Dewormed: 2, Sterilized: 2, Health: 1, Quantity: 1, Fee: 0, State: 41326, VideoAmt: 0, PhotoAmt: 1,
  Name: 'Coco', Description: 'Friendly girl rescued from a construction site. Good with kids, loves walks.',
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="block text-sm"><span className="text-ink/70">{label}</span><div className="mt-1">{children}</div></label>
}
const input = 'w-full rounded-lg bg-white px-3 py-2 ring-1 ring-bowl-200 focus:ring-bowl-500 focus:outline-none'

export default function ListPet() {
  const [l, setL] = useState<Listing>(START)
  const [need, setNeed] = useState<GbmModel | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [costs, setCosts] = useState<CareCosts | null>(null)
  const [labels, setLabels] = useState<Labels | null>(null)
  const [status, setStatus] = useState('')
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [photo, setPhoto] = useState<PhotoScores | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    // The adoption model and its tables (about 1 MB) load now; the photo model only when a photo is added.
    let live = true
    const get = (u: string) => fetch(u, { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${u}: ${r.status}`))))
    Promise.all([loadNeed(), get('/models/care_costs.json'), get('/models/labels.json')]).then(([n, c, lb]) => {
      if (live) { setNeed(n); setCosts(c); setLabels(lb); setLoadError(null) }
    }, () => { if (live) setLoadError(modelErrorMessage('adoption')) })
    return () => { live = false }
  }, [attempt])

  const set = <K extends keyof Listing>(k: K) => (v: Listing[K]) => setL((p) => ({ ...p, [k]: v }))
  const num = (k: keyof Listing) => (e: { target: { value: string } }) => set(k)(Number(e.target.value) as never)

  async function onPhoto(file: File | undefined) {
    if (!file) return
    setBusy(true)
    let models
    try { models = await loadPhotoModels(setStatus) } catch {
      setStatus(`${modelErrorMessage('photo')} The prediction below still works without a photo.`); setBusy(false); return
    }
    if (photoUrl) URL.revokeObjectURL(photoUrl)
    setPhotoUrl(URL.createObjectURL(file))
    try {
      const t0 = performance.now()
      const s = scorePhoto(models, await embedPhoto(models, file))
      setPhoto(s); setStatus(`Photo scored on your device in ${Math.round(performance.now() - t0)} ms. It was not uploaded.`)
    } catch { setStatus('This browser could not read that image. Try a JPEG or PNG.') } finally { setBusy(false) }
  }

  const result = useMemo(() => {
    if (!need || !costs) return null
    const proba = needProba(need, l, photo)
    const noPhoto = needProba(need, { ...l, PhotoAmt: 0 }, null)
    return { proba, goal: careGoal(l, proba, costs), noPhotoLong: noPhoto[4] }
  }, [need, costs, l, photo])

  const breeds = labels ? labels.breeds[l.Type === 1 ? 'dog' : 'cat'] : []
  const opt = (pairs: [number, string][]) => pairs.map(([v, n]) => <option key={v} value={v}>{n}</option>)

  return (
    <section>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Preview a listing</h1>
      <p className="mt-2 max-w-3xl text-ink/70">
        Fill in the listing as a rescuer would. The adoption model runs <strong>in your browser</strong> and updates as you
        type: how long this pet is likely to wait, and what that wait will cost. Photos are scored on your device and never uploaded.
      </p>
      <p className="mt-2 max-w-3xl rounded-xl bg-bowl-50 px-3 py-2 text-sm text-ink/70 ring-1 ring-bowl-100">
        This is the advice PetFinder.my would show while a rescuer writes a listing. Nothing here is saved or published:
        real listings are created on PetFinder.my, and FullBowl funding follows them to{' '}
        <Link to="/rescuers" className="underline underline-offset-2">verified rescuers</Link>.
      </p>

      <div className="mt-6 grid gap-8 lg:grid-cols-[1fr_400px]">
        <form className="grid gap-4 sm:grid-cols-2" onSubmit={(e) => e.preventDefault()}>
          <div className="sm:col-span-2">
            <Field label="Photo (first photo of the listing)">
              <input type="file" accept="image/*" disabled={busy || !canRunPhotoModel()} onChange={(e) => onPhoto(e.target.files?.[0])}
                className="block w-full text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-bowl-600 file:px-4 file:py-2 file:text-white disabled:opacity-50" />
            </Field>
            <p className="mt-1 text-xs text-ink/55">
              {canRunPhotoModel()
                ? photoModelNotice()
                : modelErrorMessage('photo')}
            </p>
          </div>
          <Field label="Name"><input className={input} value={l.Name} onChange={(e) => set('Name')(e.target.value)} /></Field>
          <Field label="Species">
            <select className={input} value={l.Type} onChange={(e) => setL((p) => ({ ...p, Type: Number(e.target.value), Breed1: 307, Breed2: 0 }))}>
              <option value={1}>Dog</option><option value={2}>Cat</option>
            </select>
          </Field>
          <Field label="Age (months)"><input className={input} type="number" min={0} max={255} value={l.Age} onChange={num('Age')} /></Field>
          <Field label="Gender">
            <select className={input} value={l.Gender} onChange={num('Gender')}>
              <option value={1}>Male</option><option value={2}>Female</option><option value={3}>Group (mixed)</option>
            </select>
          </Field>
          <Field label="Breed">
            <select className={input} value={l.Breed1} onChange={num('Breed1')}>{opt(breeds)}</select>
          </Field>
          <Field label="Second breed">
            <select className={input} value={l.Breed2} onChange={num('Breed2')}><option value={0}>None</option>{opt(breeds)}</select>
          </Field>
          <Field label="Main colour"><select className={input} value={l.Color1} onChange={num('Color1')}>{opt(labels?.colors ?? [])}</select></Field>
          <Field label="Second colour">
            <select className={input} value={l.Color2} onChange={num('Color2')}><option value={0}>None</option>{opt(labels?.colors ?? [])}</select>
          </Field>
          <Field label="Size when grown">
            <select className={input} value={l.MaturitySize} onChange={num('MaturitySize')}>
              <option value={1}>Small</option><option value={2}>Medium</option><option value={3}>Large</option><option value={4}>Extra large</option>
            </select>
          </Field>
          <Field label="Fur length">
            <select className={input} value={l.FurLength} onChange={num('FurLength')}>
              <option value={1}>Short</option><option value={2}>Medium</option><option value={3}>Long</option>
            </select>
          </Field>
          {(['Vaccinated', 'Dewormed', 'Sterilized'] as const).map((k) => (
            <Field key={k} label={k}>
              <select className={input} value={l[k]} onChange={num(k)}>
                <option value={1}>Yes</option><option value={2}>No</option><option value={3}>Not sure</option>
              </select>
            </Field>
          ))}
          <Field label="Health">
            <select className={input} value={l.Health} onChange={num('Health')}>
              <option value={1}>Healthy</option><option value={2}>Minor injury</option><option value={3}>Serious injury</option>
            </select>
          </Field>
          <Field label="State"><select className={input} value={l.State} onChange={num('State')}>{opt(labels?.states ?? [])}</select></Field>
          <Field label="Adoption fee (RM)"><input className={input} type="number" min={0} value={l.Fee} onChange={num('Fee')} /></Field>
          <Field label="Number of pets in this listing"><input className={input} type="number" min={1} max={20} value={l.Quantity} onChange={num('Quantity')} /></Field>
          <Field label="Number of photos"><input className={input} type="number" min={0} max={30} value={l.PhotoAmt} onChange={num('PhotoAmt')} /></Field>
          <div className="sm:col-span-2">
            <Field label="Description">
              <textarea className={`${input} h-28`} value={l.Description} onChange={(e) => set('Description')(e.target.value)} />
            </Field>
            <div className="mt-3 rounded-xl bg-bowl-50 p-3 text-sm ring-1 ring-bowl-100" aria-live="polite">
              <p className="font-medium">Listing tips from adoption studies</p>
              <ul className="mt-1 space-y-1.5">
                {listingTips(l).map((t) => (
                  <li key={t.id} className={t.flagged ? 'text-ink' : 'text-ink/70'}>
                    {t.flagged && <strong className="mr-1 text-red-700">Worth a look:</strong>}
                    {t.text} <span className="text-xs text-ink/50">({t.source})</span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-ink/50">These studies found associations on other countries' adoption sites, not proven causes.</p>
            </div>
          </div>
        </form>

        <aside className="lg:sticky lg:top-24 lg:self-start">
          <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-bowl-100">
            {photoUrl && <img src={photoUrl} alt="Uploaded pet" className="mb-4 aspect-square w-full rounded-xl object-cover" />}
            {status && <p className="mb-3 text-xs text-ink/60" aria-live="polite">{status}</p>}
            {loadError ? (
              <div role="alert" className="text-sm">
                <p className="text-red-700">{loadError}</p>
                <button type="button" onClick={() => { setLoadError(null); setAttempt((n) => n + 1) }}
                  className="mt-2 rounded-lg px-3 py-1.5 font-semibold ring-1 ring-bowl-300">Try again</button>
              </div>
            ) : !result ? <p className="text-ink/60">Loading the adoption model…</p> : (() => {
              const risk = riskBand(result.proba[4])
              return (
                <>
                  <p className="text-sm text-ink/60">Chance of waiting more than 100 days</p>
                  <p className="text-4xl font-bold tabular-nums">{Math.round(result.proba[4] * 100)}%</p>
                  <span className={`mt-1 inline-block rounded-full px-3 py-0.5 text-sm ${risk.tone}`}>{risk.label}</span>
                  <div className="mt-4 space-y-1">
                    {result.proba.map((p, i) => (
                      <div key={i} className="flex items-center gap-2 text-xs">
                        <span className="w-20 text-ink/60">{SPEED[i]}</span>
                        <div className="h-2 flex-1 rounded bg-bowl-50"><div className={`h-2 rounded ${i === 4 ? 'bg-red-400' : 'bg-bowl-400'}`} style={{ width: `${p * 100}%` }} /></div>
                        <span className="w-8 text-right tabular-nums">{Math.round(p * 100)}%</span>
                      </div>
                    ))}
                  </div>
                  {photo ? (
                    <div className="mt-4 rounded-xl bg-bowl-50 p-3 text-sm">
                      <p>Photo appeal: higher than <strong>{photo.appealPct}%</strong> of past listings.</p>
                      <div className="mt-1"><ProgressBar value={photo.appealPct} max={100} /></div>
                      <p className="mt-1 text-xs text-ink/60">Model estimate with no photo: {Math.round(result.noPhotoLong * 100)}% long-wait chance.</p>
                    </div>
                  ) : <p className="mt-4 text-sm text-ink/60">Add a photo to include the photo models.</p>}
                  <div className="mt-4 border-t border-bowl-100 pt-3">
                    <p className="text-sm text-ink/60">Care goal for the expected {Math.round(result.goal.expectedDays)}-day stay (up to day 100)</p>
                    <p className="text-2xl font-bold">RM {result.goal.goal}</p>
                    <ul className="mt-1 text-xs text-ink/70">
                      <li>Food: RM {result.goal.food}</li>
                      {result.goal.items.map(([n, v]) => <li key={n}>{n}: RM {v}</li>)}
                      <li className="text-ink/60">Still waiting after day 100: +RM {result.goal.extension} every 30 days</li>
                    </ul>
                  </div>
                </>
              )
            })()}
          </div>
        </aside>
      </div>
    </section>
  )
}
