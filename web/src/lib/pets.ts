// Demo pet catalogue: generated offline by tools/build_demo_pets.py from the Need Engine + appeal model.
import { useEffect, useState } from 'react'

export interface Pet {
  id: string
  name: string
  type: 'dog' | 'cat'
  ageMonths: number
  gender: 'male' | 'female' | 'group'
  quantity: number
  breed: string
  state: string
  photo: string | null
  description: string
  /** Need Engine class probabilities for AdoptionSpeed 0..4 */
  proba: number[]
  /** P(not adopted within 100 days) */
  longStay: number
  /** appeal percentile among demo pets, 0..100 (null if no photo) */
  appealPct: number | null
  expectedDays: number
  goalRm: number
  /** RM added to the goal for each 30 days the pet is still waiting after day 100 */
  extendRm: number
  goalItems: [string, number][]
  /** pseudonymous rescuer id (public/demo/rescuers.json) */
  rescuer: string
}

let cache: Promise<Pet[]> | null = null
export function loadPets(): Promise<Pet[]> {
  return (cache ??= fetch('/demo/pets.json', { cache: 'no-cache' }).then((r) => {
    if (!r.ok) throw new Error(`pets.json ${r.status}`)
    return r.json() as Promise<Pet[]>
  }))
}

export function usePets() {
  const [pets, setPets] = useState<Pet[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => { loadPets().then(setPets, (e) => setError(String(e))) }, [])
  return { pets, error }
}

export interface PetFunding { petId: string; raisedRm: number; gifts: number }
export interface Ledger {
  donatedRm: number; matchedRm: number; platformTipsRm: number; settledToSheltersRm: number; gifts: number; sponsorFeesRm: number
  monthlySponsors: number; sponsorshipRenewals: number; sponsorshipRollovers: number
  verifiedVisits: number; botVisitsBlocked: number; missionBountiesRm: number
  studioUnlocks: number; studioToPetsRm: number; studioToPlatformRm: number
  pools: {
    brand: string; budgetRm: number; spentRm: number; bountyRm: number; bountyBudgetRm: number; bountySpentRm: number
    dailyMatchCapRm: number; matchRatio: number; perGiftCapRm: number; simulated: boolean
    platformFeePct: number; platformFeeRm: number; sponsorInvoicedRm: number
  }[]
  byPet: PetFunding[]
  adoptedPetIds: string[]
  /** goals grown past the catalogue value because the pet is still waiting after day 100 (api/cron.ts) */
  extendedGoals?: { petId: string; goalRm: number }[]
  /** suggested-amount bandit vs its 10% uniform holdout, per impression (api/_lib/askBandit.ts) */
  askExperiment?: { holdoutShare: number } & Record<'thompson' | 'holdout', AskGroup>
  /** pets listed 100+ days ago: long-stay probability predicted at listing vs observed */
  calibrationLive?: { pets: number; predicted: number | null; observed: number | null; firstCheck: string | null }
}
export interface AskGroup { impressions: number; gifts: number; revenueRm: number; rmPerImpression: number | null }

/** Current care goal of each pet whose goal has been extended; others keep the catalogue's goalRm. */
export function goalMap(ledger: Ledger | null): Map<string, number> {
  return new Map((ledger?.extendedGoals ?? []).map((g) => [g.petId, g.goalRm]))
}

export function useLedger(refresh = 0) {
  const [ledger, setLedger] = useState<Ledger | null>(null)
  useEffect(() => {
    fetch('/api/ledger').then((r) => (r.ok ? r.json() : null)).then(setLedger, () => setLedger(null))
  }, [refresh])
  return ledger
}

export const ageLabel = (m: number) =>
  m < 12 ? `${m} month${m === 1 ? '' : 's'}` : `${Math.floor(m / 12)} yr${m >= 24 ? 's' : ''}${m % 12 ? ` ${m % 12} mo` : ''}`

/** Plain-language band for P(not adopted within 100 days). 0.3 sits just above the 28% base rate (more at risk
 *  than a typical listing); 0.5 means a long wait is more likely than not. */
export function riskBand(p: number): { label: string; tone: string } {
  if (p >= 0.5) return { label: 'High risk of a long wait', tone: 'bg-red-100 text-red-800' }
  if (p >= 0.3) return { label: 'Likely to wait a while', tone: 'bg-amber-100 text-amber-800' }
  return { label: 'Likely adopted soon', tone: 'bg-emerald-100 text-emerald-800' }
}

export interface RescuerRow {
  rescuerId: string | null; name: string; kind: string; state: string; status: string; demo: boolean; pets: number
  heldRm: number; releasableRm: number; awaitingRm: number; paidRm: number; payouts: number
}
export interface Payouts {
  totals: { heldRm: number; releasableRm: number; awaitingRm: number; paidRm: number }
  rescuers: RescuerRow[]
  recentPayouts: { id: number; rescuerId: string; name: string; amountRm: number; items: number; status: string; at: string }[]
}

export interface Rescuer { id: string; name: string; kind: 'shelter' | 'individual'; state: string; listings: number }
let rescuerCache: Promise<Map<string, Rescuer>> | null = null
/** The demo rescuers (pseudonyms of the dataset's rescuer ids), by id. */
export function useRescuers(): Map<string, Rescuer> | null {
  const [m, setM] = useState<Map<string, Rescuer> | null>(null)
  useEffect(() => {
    (rescuerCache ??= fetch('/demo/rescuers.json', { cache: 'no-cache' }).then((r) => r.ok ? r.json() : []).then((a: Rescuer[]) => new Map(a.map((x) => [x.id, x]))))
      .then(setM, () => setM(new Map()))
  }, [])
  return m
}
