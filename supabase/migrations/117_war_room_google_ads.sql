-- 117: The hub reads Google Ads spend itself (Jeff, 2026-12-28). The spend
-- in wr_ad_spend had been loaded once, on 2026-12-15, and nothing came
-- after: the script meant to run in each Google Ads account never
-- delivered. So the hub signs in to Google Ads with a Google login of
-- Jeff's (the Connect button under the War Room's bands) and pulls each
-- account's spend in the daily update and on the Refresh button
-- (src/lib/google-ads/pull.ts).
--
-- This is where that sign-in is kept: one row, the refresh token Google
-- gave. It is in a table of its own, not a column of system_settings,
-- because parts of the hub read every column of that row; nothing reads
-- this one but the pull. Row level security with no policy: only the
-- hub's server can read it.
--
-- (Applied to production 2026-12-28 via MCP.)

CREATE TABLE IF NOT EXISTS wr_google_ads_connection (
  -- Only ever one row
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  -- What the hub trades for an hour's access each time it pulls
  refresh_token TEXT NOT NULL CHECK (refresh_token <> ''),
  connected_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE wr_google_ads_connection ENABLE ROW LEVEL SECURITY;
