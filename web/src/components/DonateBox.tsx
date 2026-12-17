import { useEffect, useState } from 'react'
import type { Pet } from '../lib/pets'
import { rm } from '../lib/money'

// Suggested amounts come from the server's ask policy (api/ask.ts: Thompson sampling over amount sets, M4).
// If it cannot be reached the middle set is shown, and the gift is simply not attributed to an arm.
const FALLBACK: [number, number, number] = [10, 20, 50]
const TIPS = [0, 5, 10, 15]

export default function DonateBox({ pet, remainingRm }: { pet: Pet; remainingRm: number }) {
  const [amounts, setAmounts] = useState<[number, number, number] | null>(null)
  const [amount, setAmount] = useState<number>(0)
  useEffect(() => {
    let stop = false
    const show = (a: [number, number, number]) => { if (!stop) { setAmounts(a); setAmount(a[1]) } }
    fetch(`/api/ask?pet=${encodeURIComponent(pet.id)}`).then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((j) => show(j.amounts), () => show(FALLBACK))
    return () => { stop = true }
  }, [pet.id])
  const [custom, setCustom] = useState('')
  const [mode, setMode] = useState<'once' | 'monthly'>('once')
  const [tipPct, setTipPct] = useState(10)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const value = custom ? Number(custom) : amount
  const valid = Number.isInteger(value) && value >= 5 && value <= 1000
  const tip = Math.round(value * tipPct) / 100

  async function checkout() {
    setBusy(true); setError(null)
    try {
      const r = await fetch('/api/checkout', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ petId: pet.id, amountRm: value, mode, tipPct }),
      })
      const j = await r.json()
      if (!r.ok || !j.url) throw new Error(j.error ?? 'checkout failed')
      window.location.href = j.url
    } catch (e) {
      setError((e as Error).message); setBusy(false)
    }
  }

  return (
    <div className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-bowl-100">
      <h2 className="text-lg font-semibold">Fill {pet.name}'s bowl</h2>
      <p className="mt-1 text-sm text-ink/70">
        {remainingRm > 0 ? <>{rm(remainingRm)} still needed. </> : <>Care goal reached. Further gifts still go to {pet.name}'s rescuer for ongoing care. </>}
        A sponsor matches your gift 1:1 (up to RM 50) while the match pool lasts{mode === 'monthly' ? ' (first month)' : ''}.
      </p>

      <div className="mt-4 grid grid-cols-2 gap-2" role="group" aria-label="Frequency">
        {(['once', 'monthly'] as const).map((m) => (
          <button key={m} onClick={() => setMode(m)} aria-pressed={mode === m}
            className={`rounded-lg py-2 text-sm ${mode === m ? 'bg-bowl-600 text-white' : 'bg-bowl-50 ring-1 ring-bowl-200'}`}>
            {m === 'once' ? 'One-time' : 'Monthly sponsor'}
          </button>
        ))}
      </div>
      {mode === 'monthly' && (
        <p className="mt-2 text-xs text-ink/60">If {pet.name} is adopted, your sponsorship moves to the next most overlooked pet. Cancel any time from the link on your thank-you page.</p>
      )}

      <div className="mt-4 grid grid-cols-3 gap-2" role="group" aria-label="Amount">
        {(amounts ?? FALLBACK).map((a) => (
          <button key={a} onClick={() => { setAmount(a); setCustom('') }} aria-pressed={!custom && amount === a}
            className={`rounded-lg py-2 font-semibold ${!custom && amount === a ? 'bg-bowl-500 text-white' : 'bg-bowl-50 ring-1 ring-bowl-200'}`}>
            RM {a}
          </button>
        ))}
      </div>
      <label className="mt-2 block text-sm">
        <span className="text-ink/70">Other amount (RM 5–1,000)</span>
        <input inputMode="numeric" value={custom} onChange={(e) => setCustom(e.target.value.replace(/\D/g, ''))}
          className="mt-1 w-full rounded-lg px-3 py-2 ring-1 ring-bowl-200 focus:ring-bowl-500 focus:outline-none" placeholder="e.g. 30" />
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm text-ink/70">Optional tip to keep PetFinder.my running</legend>
        <div className="mt-1 flex gap-2">
          {TIPS.map((t) => (
            <button key={t} onClick={() => setTipPct(t)} aria-pressed={tipPct === t}
              className={`flex-1 rounded-lg py-1.5 text-sm ${tipPct === t ? 'bg-ink text-white' : 'bg-bowl-50 ring-1 ring-bowl-200'}`}>
              {t === 0 ? 'No tip' : `${t}%`}
            </button>
          ))}
        </div>
      </fieldset>

      <button disabled={!valid || busy} onClick={checkout}
        className="mt-5 w-full rounded-xl bg-bowl-600 py-3 font-semibold text-white disabled:opacity-50">
        {busy ? 'Opening secure checkout…' : valid ? `Give RM ${value}${tip ? ` + RM ${tip.toFixed(2)} tip` : ''}${mode === 'monthly' ? ' / month' : ''}` : 'Enter RM 5–1,000'}
      </button>
      {error && <p className="mt-2 text-sm text-red-700" role="alert">{error}</p>}
      <p className="mt-3 text-center text-xs text-ink/50">Stripe test mode. Use card 4242 4242 4242 4242, any future date, any CVC.</p>
    </div>
  )
}
