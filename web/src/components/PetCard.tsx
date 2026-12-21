import { Link } from 'react-router-dom'
import { ageLabel, riskBand, type Pet } from '../lib/pets'
import ProgressBar from './ProgressBar'
import { rm } from '../lib/money'

export default function PetCard({ pet, raisedRm, goalRm = pet.goalRm }: { pet: Pet; raisedRm: number; goalRm?: number }) {
  const risk = riskBand(pet.longStay)
  const pct = Math.round(pet.longStay * 100)
  return (
    <Link to={`/pet/${pet.id}`}
      className="group flex flex-col overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-bowl-100 transition hover:shadow-md active:scale-[0.99]">
      <div className="aspect-square overflow-hidden bg-bowl-100">
        {pet.photo
          ? <img src={pet.photo} alt={`Photo of ${pet.name}`} loading="lazy"
              className="h-full w-full object-cover transition group-hover:scale-105" />
          : <div className="flex h-full items-center justify-center text-sm text-ink/50">No photo yet</div>}
      </div>
      <div className="flex flex-1 flex-col gap-1.5 p-3 sm:gap-2 sm:p-4">
        <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-2">
          <h3 className="truncate text-base font-semibold sm:text-lg">{pet.name}</h3>
          <span className="shrink-0 text-xs text-ink/60">{pet.type} · {ageLabel(pet.ageMonths)}</span>
        </div>
        <span className={`self-start rounded-full px-2 py-0.5 text-[11px] font-medium sm:text-xs ${risk.tone}`}>
          <span className="sm:hidden">{pct}% long-wait risk</span>
          <span className="hidden sm:inline">{risk.label} · {pct}%</span>
        </span>
        <div className="mt-auto pt-1">
          <ProgressBar value={raisedRm} max={goalRm} />
          <p className="mt-1 text-[11px] text-ink/70 sm:text-xs">{rm(raisedRm)} of {rm(goalRm)}<span className="hidden sm:inline"> care</span> goal</p>
        </div>
      </div>
    </Link>
  )
}
