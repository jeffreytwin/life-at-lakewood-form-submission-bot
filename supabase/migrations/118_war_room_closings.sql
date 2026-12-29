-- 118: The Commission Check Schedule is the basis for all realized income
-- (Jeff, 2026-12-29); "Booked Commission This Year - Owner" stays the
-- basis for all booked income. Until now the War Room worked out both from
-- the booked report's contracts (wr_contracts), which only lists contracts
-- signed this year: a closing this year of a contract signed last year was
-- missing, so the early months read below the schedule.
--
-- wr_closings holds the schedule's own rows, one per opportunity: the
-- Salesforce report "Commission Check Schedule - Owner V2", a copy of the
-- schedule Jeff made that day with the Estimated Close Date as a column,
-- which the hub asks the relay Zap for once a day and on the War Room's
-- Refresh button (src/lib/war-room/closing-schedule.ts). Each send is the
-- whole picture for the dates the report covers; a closing outside them is
-- left as it was, so last year's stay when the report moves on to the next.
--
-- (Applied to production 2026-12-29 via MCP.)

CREATE TABLE IF NOT EXISTS wr_closings (
  salesforce_opportunity_id TEXT PRIMARY KEY,
  opportunity_name TEXT,
  account_name TEXT,
  -- The salesperson
  owner_name TEXT,
  -- The site the client came from, or a source that isn't a site
  lead_source TEXT,
  stage TEXT,
  -- When the closing is expected: the date its month is counted by
  estimated_close_date DATE,
  -- The official closing date, once the agent has entered it
  closing_date DATE,
  offering_amount NUMERIC,
  -- Gross commission before agent splits; null when the report has no such column
  revenue NUMERIC,
  -- Commission to the business owner (post-split): the income
  owner_commission NUMERIC NOT NULL DEFAULT 0,
  agent_commission NUMERIC,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- A closing is in a month by one date or the other
  CHECK (estimated_close_date IS NOT NULL OR closing_date IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_wr_closings_estimated ON wr_closings (estimated_close_date);
CREATE INDEX IF NOT EXISTS idx_wr_closings_closing ON wr_closings (closing_date);

ALTER TABLE wr_closings ENABLE ROW LEVEL SECURITY;
