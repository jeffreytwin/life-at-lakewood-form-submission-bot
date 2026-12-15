-- 104: Money in by month, from QuickBooks (Jeff, 2026-12-15). The War Room
-- shows profit two ways: booked (post-split on contracts signed in the
-- period) and realized (the income QuickBooks records for the period), each
-- less the same expenses. The income is the "Total Income" line of the same
-- Profit and Loss report that brings the expenses
-- (POST /api/webhooks/war-room/expenses).
--
-- (Applied to production 2026-12-15 via MCP.)

CREATE TABLE IF NOT EXISTS wr_income (
  -- "2026-03"
  month TEXT PRIMARY KEY CHECK (month ~ '^\d{4}-\d{2}$'),
  -- Dollars of income QuickBooks has for the month; can be below zero after a correction
  amount NUMERIC NOT NULL,
  source TEXT NOT NULL DEFAULT 'quickbooks' CHECK (source IN ('quickbooks')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE wr_income ENABLE ROW LEVEL SECURITY;
