// Listing tips (src/lib/listingTips.ts): first-person detection and which tips are flagged.
// Run: npx tsx tests/listing_tips.test.ts
import assert from 'node:assert/strict'
import { listingTips, writtenInFirstPerson } from '../src/lib/listingTips.js'

for (const s of ['I am Coco, a friendly girl.', "Hi! I'm Milo", 'Please give me a home', 'My favourite toy is a ball',
  'Rescued last week. i love walks', 'Adopt me!', 'I\u2019ve been waiting']) assert.ok(writtenInFirstPerson(s), s)
for (const s of ['Coco is a friendly girl rescued from a construction site.', 'Milo loves walks and is good with kids.',
  'Imagine coming home to this face', 'Mimi is timid at first', 'Vaccinated, dewormed; IMMUNE booster due', ''])
  assert.ok(!writtenInFirstPerson(s), s)

const flagged = (d: string, n: number) => listingTips({ Description: d, PhotoAmt: n }).filter((t) => t.flagged).map((t) => t.id)
assert.deepEqual(flagged('I am Coco', 0), ['voice', 'photos'])
assert.deepEqual(flagged('Coco is gentle', 3), [])
assert.equal(listingTips({ Description: '', PhotoAmt: 1 }).length, 4)
assert.ok(listingTips({ Description: '', PhotoAmt: 1 }).every((t) => t.source.length > 0), 'every tip names its source')
console.log('PASS listing tips: first-person detection (7 first-person, 6 third-person texts); voice and photo tips flag; every tip cites a source')
