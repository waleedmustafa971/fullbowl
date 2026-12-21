// Care-cost goal from Need Engine class probabilities. Mirrors src/fullbowl/care_cost.py.
// Codes follow the PetFinder schema (see care_cost.py docstring).

export interface PetInput {
  Type: number; Gender: number; Quantity: number
  Vaccinated: number; Dewormed: number; Sterilized: number; Health: number
}

interface Valued { value: number }
export interface CareCosts {
  food_per_day: { dog: Valued; cat: Valued }
  vaccination_course: Valued
  vaccination_booster: Valued
  deworming: Valued
  sterilisation: Record<'dog_male' | 'dog_female' | 'cat_male' | 'cat_female', Valued>
  health_treatment: { minor_injury: Valued; serious_injury: Valued }
  stay_days_by_class: { values: number[]; labels: string[] }
  goal_extension: { after_days: number; days: number }
}

export interface CareGoal {
  expectedDays: number
  pLongStay: number
  food: number
  items: [string, number][]
  goal: number
  /** food for one 30-day goal extension, added while the pet is still waiting after day 100 */
  extension: number
}

export function careGoal(pet: PetInput, proba: number[], C: CareCosts): CareGoal {
  const species = pet.Type === 1 ? 'dog' : 'cat'
  const qty = Math.max(1, Math.trunc(pet.Quantity || 1))
  const days = proba.reduce((a, p, i) => a + p * C.stay_days_by_class.values[i], 0)
  const food = days * C.food_per_day[species].value * qty
  const items: [string, number][] = []
  if (pet.Vaccinated === 2) items.push(['Vaccination course', C.vaccination_course.value * qty])
  else if (pet.Vaccinated === 3) items.push(['Vaccine booster', C.vaccination_booster.value * qty])
  if (pet.Dewormed !== 1) items.push(['Deworming', C.deworming.value * qty])
  if (pet.Sterilized !== 1) {
    const s = C.sterilisation
    const male = s[`${species}_male`].value
    const female = s[`${species}_female`].value
    const unit = pet.Gender === 1 ? male : pet.Gender === 2 ? female : (male + female) / 2
    items.push(['Sterilisation', unit * qty])
  }
  if (pet.Health === 2) items.push(['Minor treatment', C.health_treatment.minor_injury.value])
  else if (pet.Health === 3) items.push(['Serious treatment', C.health_treatment.serious_injury.value])
  return {
    expectedDays: Math.round(days * 10) / 10,
    pLongStay: Math.round(proba[4] * 10000) / 10000,
    food: Math.round(food),
    items: items.map(([n, v]) => [n, Math.round(v)]),
    extension: Math.round(C.goal_extension.days * C.food_per_day[species].value * qty),
    // rounded UP to RM10 from the displayed (rounded) lines, so the goal always covers every line item
    goal: Math.ceil((Math.round(food) + items.reduce((a, [, v]) => a + Math.round(v), 0)) / 10) * 10,
  }
}
