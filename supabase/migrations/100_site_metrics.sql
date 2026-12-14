-- 100: Site joins and hand raises on the homepage (Jeff, 2026-12-14). Two
-- numbers per site, month by month, from ten Salesforce reports a Zap sends
-- daily (POST /api/webhooks/site-metrics): "Site Joins - <site>", Leads by
-- the month they joined the site, and "Hand Raises - <site>", Leads by the
-- month of their positive response. The Overview page shows this month,
-- last month and the year to date, per site and all together.
--
-- A report only has months with records in them, so each send is the whole
-- picture for the months from its first to its last: a stored month inside
-- that span the report no longer has is dropped.
--
-- When each report last came through, and why the last one failed, go in
-- wr_syncs (migration 099), one feed per report:
-- "site_joins:Life At Lakewood", "hand_raises:Life At Parrish" and so on.
--
-- (Applied to production 2026-12-14 via MCP.)

-- ============================================================
-- SITE METRIC MONTHS: one count per number, site and month
-- ============================================================
CREATE TABLE IF NOT EXISTS site_metric_months (
  metric TEXT NOT NULL CHECK (metric IN ('site_joins', 'hand_raises')),
  -- The site as the hub spells it: "Life At Lakewood", "Life in Wellen Park",
  -- "Life At Parrish", "Life in Longboat Key", "Life At Sarasota"
  site TEXT NOT NULL,
  -- "2026-03"
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  count INTEGER NOT NULL CHECK (count >= 0),
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (metric, site, month)
);

ALTER TABLE site_metric_months ENABLE ROW LEVEL SECURITY;
