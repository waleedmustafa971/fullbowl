// Evidence-based listing tips for rescuers (List a pet). Each tip cites the study it comes from; the studies show
// associations in other countries' adoption sites, so the page presents them as tips, not promises.
//   Rix et al. 2021 (Animals 11:62): 4,460 UK shelter cats; profiles written in the third person had a shorter stay.
//   Nakamura et al. 2020 (Animals 10:152): 8,332 Australian dog profiles; dogs photographed in a kennel had the
//     shortest stays (11.5 days): adopters may favour pets who look like they need help.
//   Nakamura et al. 2019 (Animals 9:464): 70,733 Australian dog profiles; personality words (gentle, quiet, active)
//     were linked to stay length, and which words helped differed by breed.

export const KENNEL_TIP = { text: 'No need to hide the shelter: in 8,332 Australian dog profiles, dogs photographed in a kennel had the shortest stays.', source: 'Nakamura et al. 2020' }

export interface Tip { id: 'voice' | 'photos' | 'kennel' | 'personality'; text: string; source: string; flagged: boolean }

// "I am", "I'm", "my", "me" as the pet speaking. Quoted adopter speech is rare in listings; a false flag only shows a tip.
const FIRST_PERSON = /(^|[^\w'])(i|i'm|im|i've|i'll|me|my|mine|myself)(?=$|[^\w'])/i

export function writtenInFirstPerson(description: string): boolean {
  return FIRST_PERSON.test(description)
}

export function listingTips(l: { Description: string; PhotoAmt: number }): Tip[] {
  const firstPerson = writtenInFirstPerson(l.Description)
  return [
    { id: 'voice', flagged: firstPerson, source: 'Rix et al. 2021',
      text: firstPerson
        ? 'Your description speaks as the pet ("I am…"). Try the third person ("Coco is…"): in a UK study of 4,460 shelter cats, profiles written that way were rehomed sooner.'
        : 'Written in the third person ("Coco is…"), which went with shorter stays in a UK study of 4,460 shelter cats.' },
    { id: 'photos', flagged: l.PhotoAmt === 0, source: 'PetFinder.my data (models page)',
      text: l.PhotoAmt === 0
        ? 'No photos yet. In the PetFinder.my data, pets listed without a photo were the most likely to wait over 100 days.'
        : 'Photos added. Lead with the one the photo model rates highest (Pawtrait Studio ranks them).' },
    { id: 'kennel', flagged: false, ...KENNEL_TIP },
    { id: 'personality', flagged: false, source: 'Nakamura et al. 2019',
      text: 'Describe temperament in plain words (gentle, quiet, active). In 70,733 Australian dog profiles such words were linked to how long dogs waited, and which words helped differed by breed.' },
  ]
}
