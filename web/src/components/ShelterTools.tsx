import { useState } from 'react'
import type { Pet } from '../lib/pets'

/** Shelter-only actions. The key is checked server-side (constant-time); judges receive it privately. */
export default function ShelterTools({ pets, adopted, onChange, shelterKey: key, setShelterKey: setKey }:
  { pets: Pet[]; adopted: Set<string>; onChange: () => void; shelterKey: string; setShelterKey: (k: string) => void }) {
  const [petId, setPetId] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const open = pets.filter((p) => !adopted.has(p.id)).sort((a, b) => a.name.localeCompare(b.name))

  async function markAdopted() {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch('/api/adopted', {
        method: 'POST', headers: { 'content-type': 'application/json', 'x-shelter-key': key }, body: JSON.stringify({ petId }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? 'failed')
      sessionStorage.setItem('shelterKey', key)
      setMsg({ ok: true, text: j.adopted
        ? `${j.name} marked adopted. ${j.rolledOver} monthly sponsorship${j.rolledOver === 1 ? '' : 's'} moved to the next most overlooked pet.`
        : `${j.name} was already marked adopted.` })
      setPetId(''); onChange()
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }

  return (
    <div className="rounded-2xl bg-white p-5 ring-1 ring-bowl-100">
      <h2 className="text-xl font-semibold">Shelter tools</h2>
      <p className="mt-1 text-sm text-ink/60">Record an adoption. Monthly sponsors of that pet roll over automatically. Requires the shelter key.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
        <input type="password" autoComplete="off" placeholder="Shelter key" value={key} onChange={(e) => setKey(e.target.value)}
          aria-label="Shelter key" className="w-full min-w-0 rounded-lg px-3 py-2.5 ring-1 ring-bowl-200 focus:ring-bowl-500 focus:outline-none" />
        <select value={petId} onChange={(e) => setPetId(e.target.value)} aria-label="Pet"
          className="w-full min-w-0 rounded-lg bg-white px-3 py-2.5 ring-1 ring-bowl-200">
          <option value="">Choose a pet…</option>
          {open.map((p) => <option key={p.id} value={p.id}>{p.name} ({p.type}, {p.state})</option>)}
        </select>
        <button disabled={!key || !petId || busy} onClick={markAdopted}
          className="rounded-lg bg-bowl-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">
          {busy ? 'Saving…' : 'Mark adopted'}
        </button>
      </div>
      {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
    </div>
  )
}
