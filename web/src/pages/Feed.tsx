import { useMemo, useState } from 'react'
import PetCard from '../components/PetCard'
import { goalMap, useLedger, usePets } from '../lib/pets'

type Filter = 'all' | 'dog' | 'cat'

export default function Feed() {
  const { pets, error } = usePets()
  const ledger = useLedger()
  const [filter, setFilter] = useState<Filter>('all')
  const raised = useMemo(() => new Map(ledger?.byPet.map((p) => [p.petId, p.raisedRm]) ?? []), [ledger])
  const goals = useMemo(() => goalMap(ledger), [ledger])
  const adopted = useMemo(() => new Set(ledger?.adoptedPetIds ?? []), [ledger])

  // Most at-risk first: the Need Engine's P(not adopted within 100 days)
  const shown = useMemo(
    () => (pets ?? []).filter((p) => !adopted.has(p.id) && (filter === 'all' || p.type === filter))
      .sort((a, b) => b.longStay - a.longStay),
    [pets, filter, adopted],
  )

  return (
    <section>
      <div className="mb-6 max-w-3xl">
        <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Overlooked pets</h1>
        <p className="mt-2 text-ink/70">
          Sorted by how likely each pet is to wait <strong>more than 100 days</strong> for a home, as predicted by our
          adoption model. Each care goal is what that wait is expected to cost: food for the predicted stay plus missing
          vaccinations, deworming and sterilisation.
        </p>
      </div>
      <div className="mb-4 flex gap-2" role="group" aria-label="Filter by species">
        {(['all', 'dog', 'cat'] as const).map((f) => (
          <button key={f} onClick={() => setFilter(f)} aria-pressed={filter === f}
            className={`min-h-10 rounded-full px-4 text-sm ${filter === f ? 'bg-bowl-600 text-white' : 'bg-white ring-1 ring-bowl-200'}`}>
            {f === 'all' ? 'All' : f === 'dog' ? 'Dogs' : 'Cats'}
          </button>
        ))}
      </div>
      {error && <p className="text-red-700">Could not load pets: {error}</p>}
      {!pets && !error && <p className="text-ink/60">Loading…</p>}
      <div className="grid grid-cols-2 gap-3 sm:gap-5 lg:grid-cols-4">
        {shown.map((p) => <PetCard key={p.id} pet={p} raisedRm={raised.get(p.id) ?? 0} goalRm={goals.get(p.id) ?? p.goalRm} />)}
      </div>
      <p className="mt-8 text-xs text-ink/50">
        Demo uses listings from the public PetFinder.my Kaggle dataset (non-commercial use). Payments run in Stripe test mode: no real money moves.
      </p>
    </section>
  )
}
