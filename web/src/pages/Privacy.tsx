// What FullBowl stores, why, and for how long. Kept in step with db/schema.sql and api/cron.ts (RETENTION).
const ROWS: [string, string, string][] = [
  ['Your photos (Preview a listing, Pawtrait Studio)', 'Never uploaded. Decoded and scored by the model inside your browser.', 'Not stored'],
  ['Card details', 'Entered on Stripe\'s own checkout page; FullBowl never sees them. Stripe test mode: no real money moves.', 'Stripe only'],
  ['Gifts and Studio unlocks', 'Amount, pet, time and the Stripe session id, so every ringgit is accounted for on the ledger.', 'Kept (ledger)'],
  ['Network and browser hash', 'A salted one-way hash of your network (first three parts of the IP address) and browser name. Used only for abuse limits: daily caps, the bot shield, checkout rate limits. Raw IP addresses are never stored.', '14 days in the request log'],
  ['Mission visits', 'Which share link was visited, the hash above, and whether the visit unlocked a bounty, plus the session features the bot model scored (audit trail).', 'Kept if a bounty was decided; 30 days otherwise'],
  ['Owner cookie (fb_owner)', 'A random value set when you start a checkout, stored only as a hash. It lets this browser, and only this browser, manage a monthly sponsorship.', '1 year, in your browser'],
  ['Rescuer applications', 'A display name, shelter or individual, and state. Contact details are refused by the form; verification documents are checked by PetFinder.my staff outside FullBowl and never uploaded here. The network hash above limits spam applications.', 'Kept while the rescuer is active'],
  ['Vercel BotID', 'An invisible browser check by our host Vercel on checkout, share-link, rescuer-application and visit requests, to tell people from scripts.', 'Per request'],
]

export default function Privacy() {
  return (
    <section className="max-w-3xl">
      <h1 className="text-2xl font-bold tracking-tight sm:text-3xl">Privacy</h1>
      <p className="mt-2 text-ink/70">
        FullBowl has no accounts and no advertising trackers. It stores the minimum needed to keep the donation ledger
        honest and to stop bots from claiming sponsor money.
      </p>
      <div className="mt-6 divide-y divide-bowl-100 rounded-2xl bg-white ring-1 ring-bowl-100">
        {ROWS.map(([what, how, kept]) => (
          <div key={what} className="grid gap-1 p-4 sm:grid-cols-[1fr_2fr_auto] sm:gap-4">
            <p className="font-medium">{what}</p>
            <p className="text-sm text-ink/70">{how}</p>
            <p className="text-sm text-ink/55 sm:text-right">{kept}</p>
          </div>
        ))}
      </div>
      <p className="mt-4 text-sm text-ink/60">
        Old request logs and undecided visits are deleted automatically every night. This is a competition demo for
        PetFinder.my; a production deployment would add a named data controller and a contact for access and deletion
        requests under Malaysia's Personal Data Protection Act.
      </p>
    </section>
  )
}
