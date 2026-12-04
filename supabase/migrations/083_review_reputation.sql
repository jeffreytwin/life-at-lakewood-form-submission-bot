-- (Applied to production 2026-12-04 via MCP.)
-- 083: each location's standing on Google (Jeff, 2026-12-04).
--
-- The Reviews page shows, per location, its Google rating and how many
-- reviews it has, and how many it has gained lately. Google is asked once a
-- day (reviews/reputation.ts) and each answer is a row here, one per
-- location per day, so the gain over a month can be counted. The location's
-- Google profile is found from its review link and remembered by its place
-- id.
ALTER TABLE locations ADD COLUMN IF NOT EXISTS google_place_id text;

CREATE TABLE IF NOT EXISTS review_reputation (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  location_id uuid NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  source text NOT NULL DEFAULT 'google',
  -- The Eastern date Google was asked on.
  checked_on date NOT NULL,
  rating numeric(2,1),
  review_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (location_id, source, checked_on)
);

ALTER TABLE review_reputation ENABLE ROW LEVEL SECURITY;
