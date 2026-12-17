import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { rm } from '../lib/money'

interface Receipt {
  status: string; petId?: string; petName?: string | null; mode?: string
  amountRm?: number; tipRm?: number; matchRm?: number
}

export default function Thanks() {
  const [params] = useSearchParams()
  // The session id is kept for this tab only and removed from the address bar, so a copied or shared thank-you
  // link does not carry it. (Managing a sponsorship also needs this browser's owner cookie: api/portal.ts.)
  const [id] = useState(() => {
    const fromUrl = params.get('session_id')
    if (fromUrl) sessionStorage.setItem('fb_session', fromUrl)
    return fromUrl ?? (params.get('cancelled') ? null : sessionStorage.getItem('fb_session'))
  })
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('session_id')) window.history.replaceState(window.history.state, '', '/thanks')
  }, [])
  const [r, setR] = useState<Receipt | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [portalBusy, setPortalBusy] = useState(false)

  useEffect(() => {
    if (!id) return
    let tries = 0, stop = false
    const poll = async () => {
      const res = await fetch(`/api/verify?session_id=${encodeURIComponent(id)}`)
      const j = await res.json()
      if (stop) return
      if (!res.ok) return setErr(j.error ?? 'Could not verify payment')
      if (j.status === 'paid' || ++tries >= 6) return setR(j)
      setTimeout(poll, 1500) // Stripe can take a moment to mark the session paid
    }
    poll().catch((e) => !stop && setErr(String(e)))
    return () => { stop = true }
  }, [id])

  async function manage() {
    setPortalBusy(true)
    try {
      const res = await fetch('/api/portal', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sessionId: id }),
      })
      const j = await res.json()
      if (!res.ok || !j.url) throw new Error(j.error ?? 'Could not open the sponsorship page')
      window.location.href = j.url
    } catch (e) { setErr((e as Error).message); setPortalBusy(false) }
  }

  if (params.get('cancelled') === 'studio') return (
    <section className="mx-auto max-w-lg rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-bowl-100">
      <h1 className="text-2xl font-bold">No payment made</h1>
      <p className="mt-3 text-ink/70">You can close this tab. Your photos are still in the Pawtrait Studio tab.</p>
    </section>
  )
  if (!id) return <p className="text-red-700">Missing checkout session.</p>
  if (err) return <p className="text-red-700" role="alert">{err}</p>
  if (!r) return <p className="text-ink/60">Confirming your gift with Stripe…</p>
  if (r.status !== 'paid') return (
    <p>Stripe has not confirmed this payment yet ({r.status}). If you completed it, it will be recorded automatically
      within a minute. <button className="underline" onClick={() => window.location.reload()}>Check again</button></p>
  )

  const name = r.petName ?? 'this pet'
  if (r.mode === 'studio') return (
    <section className="mx-auto max-w-lg rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-bowl-100">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Card unlocked!</h1>
      <p className="mt-3 text-lg">
        {rm((r.amountRm ?? 0) + (r.tipRm ?? 0))}: <strong>{rm(r.amountRm ?? 0)}</strong> goes to {name}, one of our most overlooked pets,
        and {rm(r.tipRm ?? 0)} keeps PetFinder.my running.
      </p>
      <p className="mt-3 text-ink/70">Go back to the Pawtrait Studio tab: your full-resolution card is ready to download there.</p>
      <p className="mt-4 text-sm text-ink/60">This was a Stripe test-mode payment: no real money moved.</p>
      {r.petId && <Link to={`/pet/${r.petId}`} className="mt-6 inline-block rounded-lg px-4 py-2 ring-1 ring-bowl-200">Meet {name}</Link>}
    </section>
  )
  return (
    <section className="mx-auto max-w-lg rounded-2xl bg-white p-8 text-center shadow-sm ring-1 ring-bowl-100">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Thank you!</h1>
      <p className="mt-3 text-lg">
        You gave <strong>{rm(r.amountRm ?? 0)}</strong>{r.mode === 'monthly' && ' a month'} for {name}
        {r.matchRm ? <> and a sponsor matched <strong>{rm(r.matchRm)}</strong></> : null}.
      </p>
      {!!r.tipRm && <p className="mt-1 text-sm text-ink/70">Plus {rm(r.tipRm)}{r.mode === 'monthly' && ' a month'} to keep PetFinder.my running.</p>}
      {r.mode === 'monthly' && (
        <p className="mt-3 text-sm text-ink/70">
          Your sponsorship follows {name}. When {name} is adopted it moves to the next most overlooked pet.
        </p>
      )}
      <p className="mt-4 text-sm text-ink/60">
        Funds are held for 7 days (fraud protection), then released to the rescuer. This was a Stripe test-mode payment: no real money moved.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {r.petId && <Link to={`/pet/${r.petId}`} className="rounded-lg bg-bowl-600 px-4 py-2 text-white">Back to {name}</Link>}
        <Link to="/" className="rounded-lg px-4 py-2 ring-1 ring-bowl-200">More overlooked pets</Link>
        {r.mode === 'monthly' && (
          <button onClick={manage} disabled={portalBusy} className="rounded-lg px-4 py-2 ring-1 ring-bowl-200 disabled:opacity-50">
            {portalBusy ? 'Opening…' : 'Manage or cancel sponsorship'}
          </button>
        )}
      </div>
    </section>
  )
}
