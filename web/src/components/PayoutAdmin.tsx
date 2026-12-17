import { useEffect, useState } from 'react'
import { rm } from '../lib/money'
import { CHECKLIST, type CheckKey } from '../lib/rescuers'

interface Row { id: string; name: string; kind: string; state: string; status: string; demo: boolean; pets: number; checks: Partial<Record<CheckKey, boolean>> }

/** Staff-only: review rescuer applications, run the (simulated) payout, download a rescuer's statement. */
export default function PayoutAdmin({ shelterKey, onChange }: { shelterKey: string; onChange: () => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [draft, setDraft] = useState<Record<string, Partial<Record<CheckKey, boolean>>>>({})
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)
  const [csvFor, setCsvFor] = useState('')
  const [suspendId, setSuspendId] = useState('')
  const headers = { 'content-type': 'application/json', 'x-shelter-key': shelterKey }

  const [version, setVersion] = useState(0)
  useEffect(() => {
    if (shelterKey.length < 12) return
    let live = true
    const t = setTimeout(() => fetch('/api/rescuers?all=1', { headers: { 'x-shelter-key': shelterKey } })
      .then((r) => (r.ok ? r.json() : null)).then((j) => {
        if (!live) return
        setRows(j?.rescuers ?? null)
        if (j) sessionStorage.setItem('shelterKey', shelterKey)
      }, () => { if (live) setRows(null) }), 400)
    return () => { live = false; clearTimeout(t) }
  }, [shelterKey, version])

  async function act(body: object, done: (j: Record<string, unknown>) => string) {
    setBusy(true); setMsg(null)
    try {
      const r = await fetch((body as { action?: string }).action === 'run' ? '/api/payouts' : '/api/rescuers', { method: 'POST', headers, body: JSON.stringify(body) })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error ?? 'failed')
      setMsg({ ok: true, text: done(j) }); setVersion((v) => v + 1); onChange()
    } catch (e) { setMsg({ ok: false, text: (e as Error).message }) } finally { setBusy(false) }
  }

  async function downloadCsv() {
    setMsg(null)
    const r = await fetch(`/api/payouts?rescuer=${encodeURIComponent(csvFor)}&format=csv`, { headers: { 'x-shelter-key': shelterKey } })
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? 'failed' }); return }
    const url = URL.createObjectURL(await r.blob())
    const a = Object.assign(document.createElement('a'), { href: url, download: `fullbowl-statement-${csvFor}.csv` })
    a.click(); URL.revokeObjectURL(url)
  }

  if (!shelterKey) return null
  if (!rows) return <p className="text-sm text-ink/60">Enter a valid shelter key above to review rescuers and payouts.</p>
  const pending = rows.filter((r) => r.status !== 'verified')
  const verified = rows.filter((r) => r.status === 'verified').sort((a, b) => a.name.localeCompare(b.name))

  return (
    <div className="rounded-2xl bg-white p-5 ring-1 ring-bowl-100">
      <h2 className="text-xl font-semibold">Rescuers and payouts</h2>
      <p className="mt-1 text-sm text-ink/60">Staff only. Payouts are simulated: a payout row records what would be sent; no money moves.</p>

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={() => act({ action: 'run' }, (j) => {
          const n = (j.payouts as unknown[]).length
          return n ? `Paid ${rm(j.totalRm as number)} to ${n} rescuer${n === 1 ? '' : 's'} (simulated).` : 'Nothing to pay: every released item is already paid, held or waiting for verification.'
        })} className="rounded-lg bg-bowl-600 px-4 py-2.5 font-semibold text-white disabled:opacity-50">Run payout</button>
        <select value={csvFor} onChange={(e) => setCsvFor(e.target.value)} aria-label="Rescuer statement"
          className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2.5 ring-1 ring-bowl-200">
          <option value="">Statement for…</option>
          {verified.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.pets} pet{r.pets === 1 ? '' : 's'})</option>)}
        </select>
        <button disabled={!csvFor} onClick={downloadCsv} className="rounded-lg px-4 py-2.5 font-semibold ring-1 ring-bowl-300 disabled:opacity-50">Download CSV</button>
      </div>

      <h3 className="mt-6 font-semibold">Applications and suspended rescuers ({pending.length})</h3>
      {pending.length === 0 && <p className="mt-1 text-sm text-ink/60">None waiting.</p>}
      <ul className="mt-2 space-y-3">
        {pending.map((r) => {
          const c = { ...r.checks, ...draft[r.id] }
          return (
            <li key={r.id} className="rounded-xl p-3 ring-1 ring-bowl-100">
              <p className="font-medium">{r.name} <span className="text-sm font-normal text-ink/50">· {r.kind} · {r.state} · {r.status} · {r.id}</span></p>
              <div className="mt-2 grid gap-1 sm:grid-cols-2">
                {CHECKLIST.map((k) => (
                  <label key={k.key} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={!!c[k.key]} onChange={(e) => setDraft((d) => ({ ...d, [r.id]: { ...c, [k.key]: e.target.checked } }))} />
                    {k.label}
                  </label>
                ))}
              </div>
              <button disabled={busy} onClick={() => act({ action: 'verify', id: r.id, checks: c }, (j) =>
                j.status === 'verified' ? `${r.name} is verified.` : `Saved. Still missing: ${(j.missing as string[]).join(', ')}.`)}
                className="mt-2 rounded-lg px-3 py-1.5 text-sm font-semibold ring-1 ring-bowl-300 disabled:opacity-50">Save checks</button>
            </li>
          )
        })}
      </ul>

      {verified.length > 0 && (
        <div className="mt-6 flex flex-wrap items-center gap-3">
          <select id="suspend" aria-label="Suspend a rescuer" className="min-w-0 flex-1 rounded-lg bg-white px-3 py-2.5 ring-1 ring-bowl-200"
            onChange={(e) => setSuspendId(e.target.value)} value={suspendId}>
            <option value="">Choose a verified rescuer…</option>
            {verified.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
          <button disabled={!suspendId || busy} onClick={() => act({ action: 'suspend', id: suspendId }, () => { setSuspendId(''); return 'Suspended. Their released funds now wait until they are verified again.' })}
            className="rounded-lg px-4 py-2.5 font-semibold text-red-700 ring-1 ring-red-200 disabled:opacity-50">Suspend payouts</button>
        </div>
      )}
      {msg && <p role="status" className={`mt-3 text-sm ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.text}</p>}
    </div>
  )
}
