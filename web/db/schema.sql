-- FullBowl ledger (Neon Postgres). Idempotent: safe to run repeatedly.
-- Money is stored in sen (integer, 1 RM = 100 sen) to avoid float rounding.

CREATE TABLE IF NOT EXISTS donations (
  id              BIGSERIAL PRIMARY KEY,
  pet_id          TEXT        NOT NULL,
  mode            TEXT        NOT NULL CHECK (mode IN ('once', 'monthly')),
  amount_sen      INTEGER     NOT NULL CHECK (amount_sen > 0),
  tip_sen         INTEGER     NOT NULL DEFAULT 0 CHECK (tip_sen >= 0),   -- optional tip to PetFinder.my
  match_sen       INTEGER     NOT NULL DEFAULT 0 CHECK (match_sen >= 0), -- brand Match Pool contribution
  match_pool_id   BIGINT,
  stripe_session  TEXT        UNIQUE NOT NULL,                          -- idempotency key
  status          TEXT        NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'expired')),
  ask_arm         TEXT,                                                 -- which suggested-amount arm was shown (M4 bandit)
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  paid_at         TIMESTAMPTZ,
  settle_after    TIMESTAMPTZ                                           -- 7-day hold before payout (fraud clawback window)
);
CREATE INDEX IF NOT EXISTS donations_pet ON donations (pet_id, status);
-- 'studio' = Pawtrait Studio pay-what-you-want unlock: amount_sen goes to the featured pet, tip_sen to PetFinder.my
ALTER TABLE donations DROP CONSTRAINT IF EXISTS donations_mode_check;
ALTER TABLE donations ADD CONSTRAINT donations_mode_check CHECK (mode IN ('once', 'monthly', 'studio'));

CREATE TABLE IF NOT EXISTS match_pools (
  id              BIGSERIAL PRIMARY KEY,
  brand           TEXT        NOT NULL,
  budget_sen      INTEGER     NOT NULL,
  spent_sen       INTEGER     NOT NULL DEFAULT 0,
  match_ratio     NUMERIC     NOT NULL DEFAULT 1.0,   -- 1:1 (Karlan & List: higher ratios add nothing)
  per_gift_cap_sen INTEGER    NOT NULL DEFAULT 5000,  -- max match per gift (RM 50)
  bounty_sen      INTEGER     NOT NULL DEFAULT 20,    -- RM 0.20 per verified mission visit
  platform_fee_bp INTEGER     NOT NULL DEFAULT 1000,  -- 10% of pool to PetFinder.my (basis points)
  active          BOOLEAN     NOT NULL DEFAULT true,
  simulated       BOOLEAN     NOT NULL DEFAULT true,  -- brand funding is simulated in the demo
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (spent_sen <= budget_sen)
);

-- Mission share cards and verified visits (Community Engagement)
CREATE TABLE IF NOT EXISTS share_cards (
  id              TEXT        PRIMARY KEY,           -- short random id in the share link
  pet_id          TEXT        NOT NULL,
  sharer_hash     TEXT        NOT NULL,              -- salted hash of sharer's anonymous id
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS visits (
  id              BIGSERIAL PRIMARY KEY,
  card_id         TEXT        NOT NULL REFERENCES share_cards(id),
  visitor_hash    TEXT        NOT NULL,              -- salted hash(ip /24 + user agent); raw IP never stored
  bot_score       REAL,
  verdict         TEXT        NOT NULL CHECK (verdict IN ('credited', 'bot', 'duplicate', 'cap', 'self', 'pending')),
  credited_sen    INTEGER     NOT NULL DEFAULT 0,
  pool_id         BIGINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (card_id, visitor_hash)
);

-- Visit verification (api/v.ts serves the landing page and issues the token; api/visit.ts decides):
-- token = one-time id embedded in the landing page, only a script running in the page sends it back.
ALTER TABLE visits ADD COLUMN IF NOT EXISTS token TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS visits_token ON visits (token);
-- reason = why the verdict was reached (ok, too_fast, model, token_relay, self, daily_cap, ...);
-- features = the session features the bot model scored (audit trail); settle_after = 7-day hold, like gifts.
ALTER TABLE visits ADD COLUMN IF NOT EXISTS decided_at TIMESTAMPTZ;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS features JSONB;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS settle_after TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS visits_visitor ON visits (visitor_hash, created_at);

-- Per-session request log: the Abuse Shield recomputes its session features from this table
CREATE TABLE IF NOT EXISTS request_log (
  id              BIGSERIAL PRIMARY KEY,
  session_hash    TEXT        NOT NULL,
  path            TEXT        NOT NULL,
  method          TEXT        NOT NULL,
  status          INTEGER     NOT NULL,
  kind            TEXT        NOT NULL,              -- html | image | css | js | api | other
  bytes           INTEGER     NOT NULL DEFAULT 0,
  has_referer     BOOLEAN     NOT NULL DEFAULT false,
  ts              TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS request_log_session ON request_log (session_hash, ts);

-- Ask-amount bandit state (M4): Beta posteriors per arm, updated on paid/abandoned checkouts
CREATE TABLE IF NOT EXISTS ask_arms (
  arm             TEXT        PRIMARY KEY,
  alpha           REAL        NOT NULL DEFAULT 1,
  beta            REAL        NOT NULL DEFAULT 1,
  revenue_sen     BIGINT      NOT NULL DEFAULT 0
);

-- M4 v2: Thompson sampling needs impressions, not just successes (api/_lib/askBandit.ts). Conversions are
-- migrated from the old success count (alpha - 1); the old alpha/beta columns are then dropped.
ALTER TABLE ask_arms ADD COLUMN IF NOT EXISTS impressions BIGINT NOT NULL DEFAULT 0;
ALTER TABLE ask_arms ADD COLUMN IF NOT EXISTS conversions BIGINT NOT NULL DEFAULT 0;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'ask_arms' AND column_name = 'alpha') THEN
    UPDATE ask_arms SET conversions = GREATEST(conversions, alpha::bigint - 1);
    UPDATE ask_arms SET impressions = GREATEST(impressions, conversions);
    ALTER TABLE ask_arms DROP COLUMN alpha;
    ALTER TABLE ask_arms DROP COLUMN beta;
  END IF;
END $$;
-- One arm per visitor and pet: a reload shows the same amounts and is not a new impression.
CREATE TABLE IF NOT EXISTS ask_impressions (
  visitor_hash    TEXT        NOT NULL,
  pet_id          TEXT        NOT NULL,
  arm             TEXT        NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (visitor_hash, pet_id)
);
-- Which policy chose the arm (10% uniform holdout vs Thompson sampling) and the probability that the mixed policy
-- showed it (propensity), so real lift can be measured and future policies evaluated offline (api/_lib/askBandit.ts).
-- Impressions logged before this column existed were all Thompson sampling.
ALTER TABLE ask_impressions ADD COLUMN IF NOT EXISTS policy TEXT NOT NULL DEFAULT 'thompson' CHECK (policy IN ('thompson', 'holdout'));
ALTER TABLE ask_impressions ADD COLUMN IF NOT EXISTS propensity REAL CHECK (propensity > 0 AND propensity <= 1);
ALTER TABLE donations ADD COLUMN IF NOT EXISTS ask_policy TEXT CHECK (ask_policy IN ('thompson', 'holdout'));

-- Demo seed: one simulated brand pool so judges can see matching + bounties work
INSERT INTO match_pools (brand, budget_sen, match_ratio, bounty_sen, simulated)
SELECT 'Demo Pet Food Co. (simulated sponsor)', 500000, 1.0, 20, true
WHERE NOT EXISTS (SELECT 1 FROM match_pools);

-- Server-side pet catalogue (seeded from the demo catalogue by db/seed_pets.mjs). The API trusts only this
-- table for pet existence, names and goals, never values sent by the browser.
CREATE TABLE IF NOT EXISTS pets (
  id              TEXT        PRIMARY KEY,
  name            TEXT        NOT NULL,
  long_stay       REAL        NOT NULL,                 -- Need Engine P(not adopted within 100 days)
  goal_sen        INTEGER     NOT NULL CHECK (goal_sen > 0),
  adopted_at      TIMESTAMPTZ
);
-- Only pets in the current demo catalogue are listed: checkout and rollovers never use an unlisted pet.
ALTER TABLE pets ADD COLUMN IF NOT EXISTS listed BOOLEAN NOT NULL DEFAULT true;

-- Monthly sponsorships: follow the pet, and roll over to the next most overlooked pet on adoption.
CREATE TABLE IF NOT EXISTS sponsorships (
  subscription_id TEXT        PRIMARY KEY,              -- Stripe subscription id
  pet_id          TEXT        NOT NULL REFERENCES pets(id),
  first_pet_id    TEXT        NOT NULL REFERENCES pets(id),
  amount_sen      INTEGER     NOT NULL,
  tip_sen         INTEGER     NOT NULL DEFAULT 0,
  status          TEXT        NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sponsorships_pet ON sponsorships (pet_id, status);

CREATE TABLE IF NOT EXISTS sponsorship_events (
  id              BIGSERIAL PRIMARY KEY,
  subscription_id TEXT        NOT NULL REFERENCES sponsorships(subscription_id),
  kind            TEXT        NOT NULL CHECK (kind IN ('started', 'renewed', 'rolled_over', 'cancelled')),
  from_pet_id     TEXT,
  to_pet_id       TEXT,
  ref             TEXT,                                 -- Stripe invoice / session id
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Webhook idempotency: each Stripe event is processed at most once.
CREATE TABLE IF NOT EXISTS stripe_events (
  id              TEXT        PRIMARY KEY,
  type            TEXT        NOT NULL,
  received_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- v3 integrity (2026-12-17) ------------------------------------------------------------------------------------
-- Separate budgets: mission bounties can never use up the money promised to match donors (and vice versa).
-- budget_sen/spent_sen stay the MATCH budget; bounties get their own. On first run, bounty spend recorded so far
-- is moved out of the match budget into the new bounty budget.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'match_pools' AND column_name = 'bounty_budget_sen') THEN
    ALTER TABLE match_pools ADD COLUMN bounty_budget_sen INTEGER NOT NULL DEFAULT 0;
    ALTER TABLE match_pools ADD COLUMN bounty_spent_sen INTEGER NOT NULL DEFAULT 0;
    UPDATE match_pools mp SET bounty_spent_sen = b.sen, spent_sen = mp.spent_sen - b.sen
      FROM (SELECT pool_id, SUM(credited_sen)::int AS sen FROM visits WHERE pool_id IS NOT NULL GROUP BY pool_id) b
      WHERE b.pool_id = mp.id;
    UPDATE match_pools SET bounty_budget_sen = GREATEST(100000, bounty_spent_sen) WHERE simulated;
    ALTER TABLE match_pools ADD CONSTRAINT match_pools_bounty_check CHECK (bounty_spent_sen <= bounty_budget_sen);
  END IF;
END $$;
-- Daily ceiling on matching, so a burst of (free, test-mode) gifts cannot drain a sponsor's pool in one day.
ALTER TABLE match_pools ADD COLUMN IF NOT EXISTS daily_match_cap_sen INTEGER NOT NULL DEFAULT 50000;

-- Network identity (salted hash of the /24 or /64 network only, without the user agent): caps that a bot cannot
-- reset by rotating its user-agent string. Raw IPs are still never stored.
ALTER TABLE visits ADD COLUMN IF NOT EXISTS network_hash TEXT;
CREATE INDEX IF NOT EXISTS visits_network ON visits (network_hash, decided_at);
CREATE INDEX IF NOT EXISTS visits_card_decided ON visits (card_id, decided_at);
ALTER TABLE share_cards ADD COLUMN IF NOT EXISTS sharer_network TEXT;
CREATE INDEX IF NOT EXISTS share_cards_network ON share_cards (sharer_network, created_at);
CREATE INDEX IF NOT EXISTS share_cards_pet ON share_cards (pet_id);
ALTER TABLE donations ADD COLUMN IF NOT EXISTS network_hash TEXT;
CREATE INDEX IF NOT EXISTS donations_network ON donations (network_hash, paid_at);
-- Owner key: hash of a random HttpOnly cookie set at checkout. Managing a sponsorship (Stripe portal) needs the
-- donor's own browser, not just the session id that appears in the thank-you URL.
ALTER TABLE donations ADD COLUMN IF NOT EXISTS owner_hash TEXT;
-- Retention job (api/cron.ts) deletes request_log rows by age.
CREATE INDEX IF NOT EXISTS request_log_ts ON request_log (ts);

-- v4 rescuers and payouts (2026-12-17) ---------------------------------------------------------------------------
-- FullBowl is an add-on to PetFinder.my, where rescuers already have accounts. A rescuer opts in to receive FullBowl
-- funds; PetFinder.my staff verify a short checklist before any money is released. Only verified rescuers are paid.
CREATE TABLE IF NOT EXISTS rescuers (
  id              TEXT        PRIMARY KEY,              -- demo: "r" + pseudonym of the dataset RescuerID; applicants: "a" + random
  name            TEXT        NOT NULL,
  kind            TEXT        NOT NULL CHECK (kind IN ('shelter', 'individual')),
  state           TEXT        NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'applied' CHECK (status IN ('applied', 'verified', 'suspended')),
  checks          JSONB       NOT NULL DEFAULT '{}'::jsonb,  -- verification checklist items confirmed by staff
  demo            BOOLEAN     NOT NULL DEFAULT false,   -- seeded from the dataset; verification is simulated
  network_hash    TEXT,                                 -- applicant's network (rate limit); never a raw IP
  applied_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS rescuers_network ON rescuers (network_hash, applied_at);
ALTER TABLE pets ADD COLUMN IF NOT EXISTS rescuer_id TEXT REFERENCES rescuers(id);
-- Goal extensions: the care goal funds a stay of up to 100 days (where the adoption data stops). A pet still listed
-- and not adopted after that gets extend_sen (30 more days of food) added to goal_sen, and again every 30 days
-- (api/cron.ts). listed_at starts the clock; extensions counts the steps so a re-seed keeps them.
ALTER TABLE pets ADD COLUMN IF NOT EXISTS listed_at  TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE pets ADD COLUMN IF NOT EXISTS extend_sen INTEGER     NOT NULL DEFAULT 0 CHECK (extend_sen >= 0);
ALTER TABLE pets ADD COLUMN IF NOT EXISTS extensions INTEGER     NOT NULL DEFAULT 0 CHECK (extensions >= 0);
-- Calibration monitoring: the long-stay probability as predicted when the pet was listed, frozen (a re-seed with a
-- newer model updates long_stay but never this), compared with what happened 100 days later (api/ledger.ts).
ALTER TABLE pets ADD COLUMN IF NOT EXISTS listed_long_stay REAL CHECK (listed_long_stay BETWEEN 0 AND 1);
UPDATE pets SET listed_long_stay = long_stay WHERE listed_long_stay IS NULL;

-- A payout batches every released item (gift + match, or mission bounty) of one rescuer. Each item points at its
-- payout, so no item can be paid twice. In the demo payouts are simulated: no money moves.
CREATE TABLE IF NOT EXISTS payouts (
  id              BIGSERIAL   PRIMARY KEY,
  rescuer_id      TEXT        NOT NULL REFERENCES rescuers(id),
  amount_sen      INTEGER     NOT NULL CHECK (amount_sen > 0),
  gifts_sen       INTEGER     NOT NULL DEFAULT 0,
  matches_sen     INTEGER     NOT NULL DEFAULT 0,
  bounties_sen    INTEGER     NOT NULL DEFAULT 0,
  items           INTEGER     NOT NULL,
  status          TEXT        NOT NULL DEFAULT 'simulated' CHECK (status IN ('simulated', 'sent')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (amount_sen = gifts_sen + matches_sen + bounties_sen)
);
CREATE INDEX IF NOT EXISTS payouts_rescuer ON payouts (rescuer_id, created_at);
ALTER TABLE donations ADD COLUMN IF NOT EXISTS payout_id BIGINT REFERENCES payouts(id);
ALTER TABLE visits ADD COLUMN IF NOT EXISTS payout_id BIGINT REFERENCES payouts(id);
