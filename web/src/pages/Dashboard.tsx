import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import ProgressBar from '../components/ProgressBar'
import PayoutAdmin from '../components/PayoutAdmin'
import ShelterTools from '../components/ShelterTools'
import { goalMap, useLedger, usePets, type Ledger } from '../lib/pets'
import { rm } from '../lib/money'

function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl bg-white p-3 ring-1 ring-bowl-100 sm:p-4">
      <p className="text-[11px] uppercase tracking-wide text-ink/50 sm:text-xs">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums sm:text-2xl">{value}</p>
      {note && <p className="mt-0.5 text-xs text-ink/50">{note}</p>}
    </div>
  )
}

/** The checks the models page promises after launch, computed live from the ledger (api/ledger.ts). */
function LiveChecks({ ledger }: { ledger: Ledger }) {
  const ax = ledger.askExperiment, cl = ledger.calibrationLive
  if (!ax || !cl) return null
  const pct = (x: number) => `${(100 * x).toFixed(1)}%`
  const due = cl.firstCheck ? new Date(cl.firstCheck).toLocaleDateString('en-MY', { day: 'numeric', month: 'long', year: 'numeric' }) : null
  return (
    <div className="mt-10">
      <h2 className="text-xl font-semibold">Live model checks</h2>
      <p className="mt-1 max-w-3xl text-sm text-ink/70">
        What the simulations could only assume, measured on real visitors as they arrive (method on the{' '}
        <Link to="/models" className="underline underline-offset-2">models page</Link>).
      </p>
      <div className="mt-3 grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl bg-white p-4 ring-1 ring-bowl-100">
          <p className="font-medium">Suggested amounts: bandit vs random holdout</p>
          <table className="mt-2 w-full text-sm">
            <thead><tr className="text-left text-ink/50"><th className="py-1">Policy</th><th className="text-right">Shown</th><th className="text-right">Gifts</th><th className="text-right">RM per view</th></tr></thead>
            <tbody>
              {(['thompson', 'holdout'] as const).map((k) => (
                <tr key={k} className="border-t border-bowl-100">
                  <td className="py-1">{k === 'thompson' ? 'Thompson sampling' : `Random (${Math.round(ax.holdoutShare * 100)}% holdout)`}</td>
                  <td className="text-right tabular-nums">{ax[k].impressions}</td>
                  <td className="text-right tabular-nums">{ax[k].gifts}</td>
                  <td className="text-right tabular-nums">{ax[k].rmPerImpression === null ? '–' : ax[k].rmPerImpression.toFixed(2)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-ink/50">Lift is only claimed once both groups have enough gifts for a confidence interval that excludes zero.</p>
        </div>
        <div className="rounded-2xl bg-white p-4 ring-1 ring-bowl-100">
          <p className="font-medium">Calibration on real outcomes</p>
          {cl.pets > 0 && cl.predicted !== null && cl.observed !== null ? (
            <p className="mt-2 text-sm">
              Of <strong>{cl.pets}</strong> pets listed at least 100 days ago, the model predicted{' '}
              <strong>{pct(cl.predicted)}</strong> would still be waiting at day 100; <strong>{pct(cl.observed)}</strong> were.
            </p>
          ) : (
            <p className="mt-2 text-sm">
              No pet has been listed for 100 days yet{due ? <>; the first check is due on <strong>{due}</strong></> : ''}. Each
              pet's prediction is frozen when it is listed, so the comparison stays honest when the model is updated.
            </p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function Dashboard() {
  const [refresh, setRefresh] = useState(0)
  const [shelterKey, setShelterKey] = useState(() => sessionStorage.getItem('shelterKey') ?? '')
  const ledger = useLedger(refresh)
  const { pets } = usePets()
  const byId = useMemo(() => new Map(pets?.map((p) => [p.id, p]) ?? []), [pets])

  if (!ledger) return <p className="text-ink/60">Loading ledger…</p>
  return (
    <section>
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Shelter dashboard</h1>
      <p className="mt-2 max-w-3xl text-ink/70">Live from the donation ledger. Every figure comes from Stripe-confirmed (test-mode) payments.</p>
      <p className="mt-2 max-w-3xl rounded-xl bg-bowl-50 px-3 py-2 text-sm text-ink/70 ring-1 ring-bowl-100">
        Demo note: in Stripe test mode anyone can give with a test card, so these totals include testers' gifts. Sponsor
        matching is limited per network per day and per pool per day, so test gifts cannot empty a sponsor's pool.
      </p>

      <div className="mt-6 grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        <Stat label="Donated" value={rm(ledger.donatedRm)} note={`${ledger.gifts} gift${ledger.gifts === 1 ? "" : "s"}`} />
        <Stat label="Matched by sponsors" value={rm(ledger.matchedRm)} />
        <Stat label="Released to rescuers" value={rm(ledger.settledToSheltersRm)} note="after 7-day hold" />
        <Stat label="Active monthly sponsors" value={String(ledger.monthlySponsors)}
          note={`${ledger.sponsorshipRenewals} renewals · ${ledger.sponsorshipRollovers} rolled over on adoption`} />
        <Stat label="Tips to PetFinder.my" value={rm(ledger.platformTipsRm)} note="optional, donor-chosen" />
        <Stat label="Sponsor platform fees" value={rm(ledger.sponsorFeesRm)} note="invoiced to sponsors on top of their pool spend" />
        <Stat label="Pawtrait Studio" value={rm(ledger.studioToPetsRm + ledger.studioToPlatformRm)}
          note={`${ledger.studioUnlocks} unlock${ledger.studioUnlocks === 1 ? '' : 's'} · half to pets, half to PetFinder.my`} />
        <Stat label="Verified mission visits" value={String(ledger.verifiedVisits)}
          note={`${rm(ledger.missionBountiesRm)} in bounties from the sponsor pool`} />
        <Stat label="Bot visits blocked" value={String(ledger.botVisitsBlocked)} note="no bounty paid" />
      </div>

      <div className="mt-10">
        <ShelterTools pets={pets ?? []} adopted={new Set(ledger.adoptedPetIds)} onChange={() => setRefresh((n) => n + 1)}
          shelterKey={shelterKey} setShelterKey={setShelterKey} />
      </div>
      <div className="mt-4"><PayoutAdmin shelterKey={shelterKey} onChange={() => setRefresh((n) => n + 1)} /></div>
      <p className="mt-3 text-sm text-ink/60">
        Where each rescuer's money is (held, ready, paid): <Link to="/rescuers" className="underline underline-offset-2">For rescuers</Link>.
      </p>

      <LiveChecks ledger={ledger} />

      <h2 className="mt-10 text-xl font-semibold">Sponsor match pools</h2>
      <div className="mt-3 space-y-3">
        {ledger.pools.map((p) => (
          <div key={p.brand} className="rounded-2xl bg-white p-4 ring-1 ring-bowl-100">
            <p className="font-medium">{p.brand}</p>
            <div className="mt-3 flex justify-between gap-3 text-sm">
              <span>Gift matching</span>
              <span className="tabular-nums">{rm(p.spentRm)} of {rm(p.budgetRm)}</span>
            </div>
            <div className="mt-1"><ProgressBar value={p.spentRm} max={p.budgetRm} /></div>
            <p className="mt-1 text-xs text-ink/50">
              {p.matchRatio === 1 ? '1:1' : `${p.matchRatio}:1`}, up to {rm(p.perGiftCapRm)} per gift and {rm(p.dailyMatchCapRm)} per day
            </p>
            <div className="mt-3 flex justify-between gap-3 text-sm">
              <span>Mission visit bounties</span>
              <span className="tabular-nums">{rm(p.bountySpentRm)} of {rm(p.bountyBudgetRm)}</span>
            </div>
            <div className="mt-1"><ProgressBar value={p.bountySpentRm} max={p.bountyBudgetRm} /></div>
            <p className="mt-1 text-xs text-ink/50">{rm(p.bountyRm)} per verified visit. A separate budget, so bounties never reduce matching.</p>
            <p className="mt-3 text-sm">
              Invoiced to the sponsor: <strong className="tabular-nums">{rm(p.sponsorInvoicedRm)}</strong>{' '}
              <span className="text-ink/60">= {rm(p.spentRm + p.bountySpentRm)} spent on pets + {p.platformFeePct}% platform fee ({rm(p.platformFeeRm)}).
              Pets receive the full match and bounty.</span>
            </p>
            {p.simulated && <p className="mt-2 text-xs text-ink/50">Simulated sponsor for the demo.</p>}
          </div>
        ))}
      </div>

      <h2 className="mt-10 text-xl font-semibold">Funding by pet</h2>
      {ledger.byPet.length === 0
        ? <p className="mt-2 text-ink/60">No gifts yet. <Link to="/" className="underline">Make the first one</Link>.</p>
        : (
          <table className="mt-3 w-full text-sm">
            <thead><tr className="text-left text-ink/50"><th className="py-2">Pet</th><th>Gifts</th><th className="text-right">Raised (all sources)</th><th className="text-right">Goal</th></tr></thead>
            <tbody>
              {ledger.byPet.map((r) => {
                const p = byId.get(r.petId)
                return (
                  <tr key={r.petId} className="border-t border-bowl-100">
                    <td className="py-2">{p ? <Link className="underline" to={`/pet/${r.petId}`}>{p.name}</Link> : r.petId}</td>
                    <td>{r.gifts}</td>
                    <td className="text-right tabular-nums">{rm(r.raisedRm)}</td>
                    <td className="text-right tabular-nums">{p ? rm(goalMap(ledger).get(r.petId) ?? p.goalRm) : '–'}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
    </section>
  )
}
