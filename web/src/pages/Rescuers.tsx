import { useEffect, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { HOLD_DAYS } from '../lib/limits'
import { rm } from '../lib/money'
import type { Payouts } from '../lib/pets'
import { CHECKLIST, MY_STATES, validRescuerName } from '../lib/rescuers'

const input = 'w-full min-w-0 rounded-lg bg-white px-3 py-2.5 ring-1 ring-bowl-200 focus:ring-bowl-500 focus:outline-none'

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-bowl-100 sm:p-4">
      <p className="text-[11px] uppercase tracking-wide text-ink/50 sm:text-xs">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{value}</p>
      <p className="mt-0.5 text-xs text-ink/50">{note}</p>
    </div>
  )
}

function Apply() {
  const [name, setName] = useState('')
  const [kind, setKind] = useState<'shelter' | 'individual'>('shelter')
  const [state, setState] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const nameOk = validRescuerName(name)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/rescuers', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'apply', name, kind, state }) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? 'Something went wrong. Please try again.')
      setMsg({ ok: true, text: `Application received (reference ${j.id}). PetFinder.my staff will check the four items above; nothing is paid out before that.` })
      setName('')
    } catch (err) { setMsg({ ok: false, text: (err as Error).message }) } finally { setBusy(false) }
  }

  return (
    <form onSubmit={submit} className="rounded-2xl bg-white p-5 ring-1 ring-bowl-100">
      <h2 className="text-xl font-semibold">Opt in to FullBowl funding</h2>
      <p className="mt-1 text-sm text-ink/60">
        Only a display name, whether you are a shelter or an individual, and your state. Please do not enter phone
        numbers, emails or links: staff contact you through your PetFinder.my account.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[2fr_1fr_1fr_auto]">
        <label className="block text-sm"><span className="text-ink/70">Display name</span>
          <input className={`mt-1 ${input}`} value={name} maxLength={60} onChange={(e) => setName(e.target.value)} placeholder="e.g. Kind Paws Shelter"
            aria-invalid={name.length > 0 && !nameOk} aria-describedby="name-hint" /></label>
        <label className="block text-sm"><span className="text-ink/70">You are</span>
          <select className={`mt-1 ${input}`} value={kind} onChange={(e) => setKind(e.target.value as 'shelter' | 'individual')}>
            <option value="shelter">A shelter</option><option value="individual">An individual</option>
          </select></label>
        <label className="block text-sm"><span className="text-ink/70">State</span>
          <select className={`mt-1 ${input}`} value={state} onChange={(e) => setState(e.target.value)}>
            <option value="">Choose…</option>{MY_STATES.map((s) => <option key={s}>{s}</option>)}
          </select></label>
        <button disabled={!nameOk || !state || busy}
          className="self-end rounded-lg bg-bowl-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">{busy ? 'Sending…' : 'Apply'}</button>
      </div>
      <p id="name-hint" className={`mt-2 text-xs ${name.length > 0 && !nameOk ? 'text-red-700' : 'text-ink/50'}`}>
        3 to 60 letters, digits and simple punctuation, at most 4 digits.
      </p>
      {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
    </form>
  )
}

export default function Rescuers() {
  const [data, setData] = useState<Payouts | null>(null)
  const [error, setError] = useState(false)
  const [showAll, setShowAll] = useState(false)
  useEffect(() => {
    fetch('/api/rescuers?view=payouts').then((r) => r.ok ? r.json() : Promise.reject(new Error(String(r.status)))).then(setData, () => setError(true))
  }, [])
  const funded = data?.rescuers.filter((r) => r.heldRm + r.releasableRm + r.awaitingRm + r.paidRm > 0) ?? []
  const rows = showAll ? data?.rescuers ?? [] : funded

  return (
    <section className="max-w-4xl">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">For rescuers</h1>
      <p className="mt-2 text-ink/70">
        You already list pets on PetFinder.my. FullBowl adds funding to those listings: gifts, sponsor matches and
        mission bounties for each pet's care goal. To receive the money you opt in once, and PetFinder.my checks four
        things before the first payout.
      </p>

      <ol className="mt-6 grid gap-3 sm:grid-cols-4">
        {[
          ['A gift arrives', 'Paid through Stripe. The ledger records the pet, amount, any sponsor match and the time.'],
          [`${HOLD_DAYS}-day hold`, 'Time for card disputes and fraud checks before money moves.'],
          ['Verified?', 'Money for a rescuer who is not verified, or is suspended, waits. It is never lost or moved to another rescuer.'],
          ['Payout', 'A payout run pays everything released, per rescuer. Each item records its payout, so nothing is paid twice.'],
        ].map(([t, d], i) => (
          <li key={t} className="rounded-2xl bg-white p-4 ring-1 ring-bowl-100">
            <p className="text-xs font-semibold text-bowl-700">Step {i + 1}</p>
            <p className="mt-1 font-medium">{t}</p>
            <p className="mt-1 text-sm text-ink/65">{d}</p>
          </li>
        ))}
      </ol>

      <h2 className="mt-10 text-xl font-semibold">What PetFinder.my verifies</h2>
      <ul className="mt-3 space-y-2">
        {CHECKLIST.map((c) => (
          <li key={c.key} className="rounded-xl bg-white px-4 py-3 ring-1 ring-bowl-100">
            <p className="font-medium">{c.label}</p><p className="text-sm text-ink/65">{c.detail}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-sm text-ink/60">All four are required. Documents are checked by staff outside FullBowl and never uploaded here.</p>

      <div className="mt-8"><Apply /></div>

      <h2 className="mt-10 text-xl font-semibold">Where the money is</h2>
      <p className="mt-1 text-sm text-ink/60">
        Live from the ledger, for every rescuer. Names are pseudonyms of the dataset's rescuer ids; in this demo their
        verification is simulated and payouts are recorded but no money moves (Stripe test mode).
      </p>
      {error && <p className="mt-3 text-sm text-red-700">The ledger could not be loaded. Please refresh.</p>}
      {!data && !error && <p className="mt-3 text-ink/60">Loading…</p>}
      {data && (
        <>
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Tile label="Held" value={rm(data.totals.heldRm)} note={`in the ${HOLD_DAYS}-day hold`} />
            <Tile label="Ready to pay" value={rm(data.totals.releasableRm)} note="verified, hold over" />
            <Tile label="Awaiting verification" value={rm(data.totals.awaitingRm)} note="waits for the rescuer" />
            <Tile label="Paid out" value={rm(data.totals.paidRm)} note="simulated payouts" />
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[34rem] text-sm">
              <thead><tr className="text-left text-ink/50">
                <th className="py-2">Rescuer</th><th>Pets</th><th className="text-right">Held</th><th className="text-right">Ready</th>
                <th className="text-right">Awaiting</th><th className="text-right">Paid</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.rescuerId ?? r.name} className="border-t border-bowl-100">
                    <td className="py-2">{r.name}{r.state && <span className="text-ink/50"> · {r.state}</span>}</td>
                    <td className="tabular-nums">{r.pets || '–'}</td>
                    <td className="text-right tabular-nums">{rm(r.heldRm)}</td>
                    <td className="text-right tabular-nums">{rm(r.releasableRm)}</td>
                    <td className="text-right tabular-nums">{rm(r.awaitingRm)}</td>
                    <td className="text-right tabular-nums">{rm(r.paidRm)}</td>
                  </tr>
                ))}
                {rows.length === 0 && <tr><td colSpan={6} className="py-3 text-ink/60">No gifts yet. <Link to="/" className="underline">Make the first one</Link>.</td></tr>}
              </tbody>
            </table>
          </div>
          {data.rescuers.length > funded.length && (
            <button onClick={() => setShowAll((v) => !v)} className="mt-2 text-sm underline underline-offset-2">
              {showAll ? 'Show only rescuers with funds' : `Show all ${data.rescuers.length} rescuers`}
            </button>
          )}
          {data.recentPayouts.length > 0 && (
            <>
              <h3 className="mt-6 font-semibold">Recent payouts</h3>
              <ul className="mt-2 space-y-1 text-sm">
                {data.recentPayouts.map((p) => (
                  <li key={p.id} className="flex justify-between gap-3 border-t border-bowl-100 py-1.5">
                    <span>{p.name} · {p.items} item{p.items === 1 ? '' : 's'}</span>
                    <span className="tabular-nums">{rm(p.amountRm)} <span className="text-ink/50">{p.status} · {new Date(p.at).toLocaleDateString()}</span></span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </section>
  )
}
