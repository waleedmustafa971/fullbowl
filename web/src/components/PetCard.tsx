import { Link } from 'react-router-dom'
import { ageLabel, riskBand, type Pet } from '../lib/pets'
import ProgressBar from './ProgressBar'
import { rm } from '../lib/money'

export default function PetCard({ pet, raisedRm }: { pet: Pet; raisedRm: number }) {
  const risk = riskBand(pet.longStay)
  return (
    <Link to={`/pet/${pet.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-bowl-100 transition hover:shadow-md">
      <div className="aspect-square overflow-hidden bg-bowl-100">
        {pet.photo
          ? <img src={pet.photo} alt={`Photo of ${pet.name}`} loading="lazy"
              className="h-full w-full object-cover transition group-hover:scale-105" />
          : <div className="flex h-full items-center justify-center text-sm text-ink/50">No photo yet</div>}
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="truncate text-lg font-semibold">{pet.name}</h3>
          <span className="shrink-0 text-xs text-ink/60">{pet.type} · {ageLabel(pet.ageMonths)}</span>
        </div>
        <span className={`self-start rounded-full px-2 py-0.5 text-xs font-medium ${risk.tone}`}>
          {risk.label} · {Math.round(pet.longStay * 100)}%
        </span>
        <div className="mt-auto">
          <ProgressBar value={raisedRm} max={pet.goalRm} />
          <p className="mt-1 text-xs text-ink/70">{rm(raisedRm)} of {rm(pet.goalRm)} care goal</p>
        </div>
      </div>
    </Link>
  )
}
