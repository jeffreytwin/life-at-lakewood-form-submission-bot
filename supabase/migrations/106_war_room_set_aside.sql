-- 106: Money that leaves the business but is not a cost of running it
-- (Jeff, 2026-12-15): charitable giving, taxes, and distributions to the
-- leadership team. None of it counts toward expenses or profit; the War
-- Room shows it in its own section under Where The Money Goes. All of it is
-- read from QuickBooks by the same pull that brings the expenses
-- (POST /api/webhooks/war-room/expenses).
--
-- (Applied to production 2026-12-15 via MCP.)

CREATE TABLE IF NOT EXISTS wr_set_aside (
  -- "2026-03"
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  kind TEXT NOT NULL CHECK (kind IN ('charity', 'taxes', 'distributions')),
  -- Dollars for the month; can be below zero after a refund or correction
  amount NUMERIC NOT NULL,
  source TEXT NOT NULL DEFAULT 'quickbooks' CHECK (source IN ('quickbooks')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (month, kind)
);

ALTER TABLE wr_set_aside ENABLE ROW LEVEL SECURITY;
