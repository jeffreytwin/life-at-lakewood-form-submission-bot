-- 103: Ad spend by month, straight from the ad platform (Jeff, 2026-12-15).
-- Google Ads is most of the marketing budget and is always up to date,
-- while QuickBooks can run months behind. A small script in each Google
-- Ads account posts the account's monthly cost to
-- POST /api/webhooks/war-room/ad-spend once a day, and the War Room uses it
-- to estimate Marketing for a month the books haven't caught up on
-- (src/lib/war-room/metrics.ts, projectExpenses). It is never shown as an
-- expense by itself: QuickBooks stays the source for expenses.
--
-- (Applied to production 2026-12-15 via MCP.)

CREATE TABLE IF NOT EXISTS wr_ad_spend (
  -- Where the figure comes from
  source TEXT NOT NULL DEFAULT 'google_ads' CHECK (source IN ('google_ads')),
  -- The ad account, as it names itself ("Life At Lakewood")
  account TEXT NOT NULL,
  -- "2026-03"
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  -- Dollars spent in the month, to date for the month in progress
  cost NUMERIC NOT NULL CHECK (cost >= 0),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (source, account, month)
);

ALTER TABLE wr_ad_spend ENABLE ROW LEVEL SECURITY;
