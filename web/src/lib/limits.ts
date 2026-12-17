// Abuse and money limits, shared by the API (which enforces them) and the "How the models work" page (which
// states them), so the page can never describe different numbers from the ones the server applies.
// Tested in tests/abuse_v2.test.ts and tests/missions.test.ts.

/** Credited mission visits per day (a visit unlocks the sponsor's per-visit bounty). */
export const CAPS = {
  card: 50, // per share link
  pet: 100, // per pet, across all of its links
  network: 10, // per /24 (IPv4) or /64 (IPv6) network, across all links
  networkCard: 3, // per network per link (a household, an office)
  visitor: 5, // per visitor (network + browser), across all links
}

/** New share links per hour. */
export const SHARE_LIMITS = { visitorPerHour: 20, networkPerHour: 40 }

/** Checkout sessions per 10 minutes. */
export const CHECKOUT_LIMITS = { visitorPer10Min: 10, networkPer10Min: 30 }

/** Sponsor matching beyond the pool's own ratio, per-gift cap, budget and daily ceiling (match_pools). */
export const MATCH_LIMITS = { perNetworkPerDay: 3 }

/** Days a gift or bounty is held before it counts as released to the rescuer (fraud and chargeback window). */
export const HOLD_DAYS = 7

/** Rescuer applications per network per day (spam guard; staff review every application). */
export const RESCUER_LIMITS = { applicationsPerNetworkPerDay: 3 }
