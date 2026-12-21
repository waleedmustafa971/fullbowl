import { useEffect, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import DonateBox from '../components/DonateBox'
import ProgressBar from '../components/ProgressBar'
import { ageLabel, riskBand, useLedger, usePets, useRescuers } from '../lib/pets'
import { HOLD_DAYS } from '../lib/limits'
import { rm } from '../lib/money'

const SPEED = ['Same day', '1–7 days', '8–30 days', '31–90 days', '100+ days']

export default function PetPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const { pets, error } = usePets()
  const ledger = useLedger()
  const rescuers = useRescuers()
  const [raised, setRaised] = useState(0)
  const [sponsors, setSponsors] = useState(0)
  const [adoptedAt, setAdoptedAt] = useState<string | null>(null)
  // the server's goal: the catalogue goal plus any 30-day extensions (pet still waiting after day 100)
  const [serverGoal, setServerGoal] = useState<{ rm: number; extensions: number } | null>(null)
  // Phones: the donate box sits below the story, so a bottom bar offers a jump to it until it is on screen.
  const donateRef = useRef<HTMLElement | null>(null)
  const [donateVisible, setDonateVisible] = useState(false)
  const [donateEl, setDonateEl] = useState<HTMLElement | null>(null)
  useEffect(() => {
    if (!donateEl) return
    const io = new IntersectionObserver(([e]) => setDonateVisible(e.isIntersecting), { rootMargin: '0px 0px -30% 0px' })
    io.observe(donateEl)
    return () => io.disconnect()
  }, [donateEl])
  useEffect(() => {
    if (!id) return
    fetch(`/api/ledger?pet=${encodeURIComponent(id)}`).then((r) => (r.ok ? r.json() : null))
      .then((j) => {
        if (!j) return
        setRaised(j.raisedRm); setSponsors(j.monthlySponsors); setAdoptedAt(j.adoptedAt)
        if (typeof j.goalRm === 'number') setServerGoal({ rm: j.goalRm, extensions: j.goalExtensions ?? 0 })
      }, () => {})
  }, [id])

  if (error) return <p className="text-red-700">{error}</p>
  if (!pets) return <p className="text-ink/60">Loading…</p>
  const pet = pets.find((p) => p.id === id)
  if (!pet) return <p>Pet not found. <Link className="underline" to="/">Back to the feed</Link></p>
  const risk = riskBand(pet.longStay)
  const goalRm = serverGoal?.rm ?? pet.goalRm
  const extensions = serverGoal?.extensions ?? 0
  const gone = new Set(ledger?.adoptedPetIds ?? [])
  const next = pets.filter((p) => p.id !== pet.id && !gone.has(p.id)).sort((a, b) => b.longStay - a.longStay)[0]

  return (
    <div className="grid gap-8 pb-20 lg:grid-cols-[1fr_380px] lg:pb-0">
      <article>
        {params.get('cancelled') && (
          <p className="mb-4 rounded-lg bg-bowl-100 px-4 py-2 text-sm">Checkout cancelled. Nothing was charged.</p>
        )}
        <div className="grid gap-6 sm:grid-cols-2">
          <div className="aspect-square overflow-hidden rounded-2xl bg-bowl-100">
            {pet.photo && <img src={pet.photo} alt={`Photo of ${pet.name}`} className="h-full w-full object-cover" />}
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">{pet.name}</h1>
            <p className="mt-1 text-ink/70">
              {pet.quantity > 1 ? `${pet.quantity} ${pet.type}s` : `${pet.gender} ${pet.type}`} · {ageLabel(pet.ageMonths)} · {pet.breed} · {pet.state}
            </p>
            {adoptedAt
              ? <span className="mt-3 inline-block rounded-full bg-emerald-100 px-3 py-1 text-sm font-medium text-emerald-800">Adopted!</span>
              : <span className={`mt-3 inline-block rounded-full px-3 py-1 text-sm font-medium ${risk.tone}`}>{risk.label}</span>}
            <div className="mt-5">
              <ProgressBar value={raised} max={goalRm} />
              <p className="mt-1 text-sm"><strong>{rm(raised)}</strong> raised of {rm(goalRm)}
                {sponsors > 0 && <> · {sponsors} monthly sponsor{sponsors === 1 ? '' : 's'}</>}</p>
            </div>
          </div>
        </div>

        <section className="mt-8 rounded-2xl bg-white p-5 ring-1 ring-bowl-100">
          <h2 className="font-semibold">Why {pet.name} needs help now</h2>
          <p className="mt-1 text-sm text-ink/70">
            Our adoption model, trained on 14,993 past PetFinder.my listings and checked on rescuers it never saw,
            predicts how long {pet.name} will wait:
          </p>
          <div className="mt-3 space-y-1.5">
            {pet.proba.map((p, i) => (
              <div key={i} className="flex items-center gap-3 text-sm">
                <span className="w-24 shrink-0 text-ink/70">{SPEED[i]}</span>
                <div className="h-3 flex-1 rounded bg-bowl-50">
                  <div className={`h-3 rounded ${i === 4 ? 'bg-red-400' : 'bg-bowl-400'}`} style={{ width: `${p * 100}%` }} />
                </div>
                <span className="w-10 text-right tabular-nums">{Math.round(p * 100)}%</span>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-6 rounded-2xl bg-white p-5 ring-1 ring-bowl-100">
          <h2 className="font-semibold">Where the RM {goalRm} goes</h2>
          <table className="mt-2 w-full text-sm">
            <tbody>
              {pet.goalItems.map(([label, cost]) => (
                <tr key={label} className="border-b border-bowl-50 last:border-0">
                  <td className="py-1.5">{label}</td><td className="py-1.5 text-right tabular-nums">{rm(cost)}</td>
                </tr>
              ))}
              {extensions > 0 && (
                <tr className="border-b border-bowl-50 last:border-0">
                  <td className="py-1.5">Still waiting after day 100: {extensions * 30} more days of food</td>
                  <td className="py-1.5 text-right tabular-nums">{rm(extensions * pet.extendRm)}</td>
                </tr>
              )}
            </tbody>
          </table>
          <p className="mt-2 text-xs text-ink/50">
            Food covers the expected stay of {Math.round(pet.expectedDays)} days, counting a stay past 100 days as 100: that is
            where the adoption data ends, so nothing longer is guessed. If {pet.name} is still waiting at day 100, the goal
            grows by {rm(pet.extendRm)} (30 more days of food), and again every 30 days. Prices are Malaysian averages
            (sources on the “How the models work” page).
          </p>
        </section>

        {pet.description && (
          <section className="mt-6">
            <h2 className="font-semibold">From the rescuer</h2>
            <p className="mt-1 whitespace-pre-line text-sm text-ink/80">{pet.description}</p>
          </section>
        )}
        {rescuers?.get(pet.rescuer) && (() => {
          const r = rescuers.get(pet.rescuer)!
          return (
            <p className="mt-6 rounded-xl bg-bowl-50 px-3 py-2 text-sm text-ink/70 ring-1 ring-bowl-100">
              Listed by <strong>{r.name}</strong> ({r.kind === 'shelter' ? 'shelter' : 'individual rescuer'}, {r.state}).
              Gifts go to this rescuer after a {HOLD_DAYS}-day hold, and only once PetFinder.my has verified them.{' '}
              <Link to="/rescuers" className="underline underline-offset-2">How rescuers are paid</Link>
            </p>
          )
        })()}
      </article>
      <aside id="donate" ref={(el) => { donateRef.current = el; setDonateEl(el) }} className="scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
        {adoptedAt ? (
          <div className="rounded-2xl bg-white p-5 ring-1 ring-bowl-100">
            <h2 className="text-lg font-semibold">{pet.name} has found a home</h2>
            <p className="mt-1 text-sm text-ink/70">Thank you to everyone who helped. Monthly sponsors have moved to the next most overlooked pet.</p>
            {next && <Link to={`/pet/${next.id}`} className="mt-4 block rounded-xl bg-bowl-600 py-3 text-center font-semibold text-white">Help {next.name} next</Link>}
          </div>
        ) : <DonateBox pet={pet} remainingRm={Math.max(0, goalRm - raised)} />}
      </aside>
      {!adoptedAt && !donateVisible && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-bowl-200 bg-white/95 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(42,33,24,0.08)] backdrop-blur lg:hidden">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">Fill {pet.name}'s bowl</p>
              <p className="text-xs text-ink/60">{rm(Math.max(0, goalRm - raised))} still needed</p>
            </div>
            <button type="button" onClick={() => donateRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="shrink-0 rounded-xl bg-bowl-600 px-5 py-3 font-semibold text-white active:bg-bowl-700">Help now</button>
          </div>
        </div>
      )}
    </div>
  )
}
