// Rescuer onboarding rules, shared by the API (which enforces them) and the pages (which explain them).

/** What PetFinder.my staff confirm before any FullBowl money is released to a rescuer. All four are required. */
export const CHECKLIST = [
  { key: 'account', label: 'PetFinder.my account in good standing', detail: 'Active listings, no upheld abuse reports.' },
  { key: 'identity', label: 'Identity or organisation checked', detail: 'MyKad for individuals; Registry of Societies or SSM number for shelters.' },
  { key: 'bank', label: 'Payout account in the same name', detail: 'Bank account holder matches the verified identity.' },
  { key: 'reporting', label: 'Agrees to report what funds buy', detail: 'Receipts or photos for care paid from FullBowl funds, on request.' },
] as const
export type CheckKey = (typeof CHECKLIST)[number]['key']

/** Malaysia's 13 states and 3 federal territories. */
export const MY_STATES = [
  'Johor', 'Kedah', 'Kelantan', 'Melaka', 'Negeri Sembilan', 'Pahang', 'Perak', 'Perlis', 'Pulau Pinang', 'Sabah',
  'Sarawak', 'Selangor', 'Terengganu', 'Kuala Lumpur', 'Labuan', 'Putrajaya',
] as const

/** A display name only: letters, digits and simple punctuation, no contact details (no @, links or phone numbers). */
export function validRescuerName(name: string): boolean {
  const n = name.trim()
  return /^[\p{L}\p{N} .,'&()-]{3,60}$/u.test(n) && (n.match(/\d/g)?.length ?? 0) <= 4
}
