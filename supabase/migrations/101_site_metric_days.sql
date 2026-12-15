-- 101: Site joins and hand raises day by day (Jeff, 2026-12-14). The
-- Overview page's two cards get a date-range dropdown, Today by default,
-- and month counts (migration 100) can't say what happened today. So ten
-- more Salesforce reports, copies of the monthly ones grouped by calendar
-- day instead ("Site Joins by Day - <site>", "Hand Raises by Day - <site>"),
-- are sent to the same webhook (POST /api/webhooks/site-metrics), and each
-- day's count is kept here. Until a site's daily report has come through,
-- the page answers from the months where it can and shows a dash where it
-- can't.
--
-- As with the months, a report only has days with records in them, so each
-- send is the whole picture for the days from its first to its last: a
-- stored day inside that span the report no longer has is dropped.
--
-- Each daily report's last sync, and why the last one failed, go in
-- wr_syncs (migration 099) under its own feed, apart from the monthly
-- report's: "site_joins_days:Life At Lakewood", "hand_raises_days:Life At
-- Parrish" and so on.
--
-- (Applied to production 2026-12-14 via MCP.)

-- ============================================================
-- SITE METRIC DAYS: one count per number, site and day
-- ============================================================
CREATE TABLE IF NOT EXISTS site_metric_days (
  metric TEXT NOT NULL CHECK (metric IN ('site_joins', 'hand_raises')),
  -- The site as the hub spells it: "Life At Lakewood", "Life in Wellen Park",
  -- "Life At Parrish", "Life in Longboat Key", "Life At Sarasota"
  site TEXT NOT NULL,
  -- The calendar day, as Salesforce groups it
  day DATE NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 0),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (metric, site, day)
);

ALTER TABLE site_metric_days ENABLE ROW LEVEL SECURITY;
