-- 099: War Room live numbers (Jeff, 2026-12-14). The War Room's revenue
-- numbers stop being sample figures: booked contracts arrive from the
-- Salesforce report "Booked Commission This Year - Owner" through a Zap
-- (POST /api/webhooks/war-room/booked-revenue), and expenses are entered
-- by month on the page, so profit is real.
--
-- The business tracks BOOKED numbers: a contract counts in the month its
-- contract was executed, not the month it closes. Every send of the report
-- is the whole picture for its window, so the window's rows are replaced.
--
-- No expense figures are stored here: they are entered from the page.
--
-- (Applied to production 2026-12-14 via MCP.)

-- ============================================================
-- CONTRACTS: one row per booked contract (Salesforce Opportunity)
-- ============================================================
CREATE TABLE IF NOT EXISTS wr_contracts (
  salesforce_opportunity_id TEXT PRIMARY KEY,
  opportunity_name TEXT,
  account_name TEXT,
  -- The salesperson
  owner_name TEXT,
  -- The site the client came from ("Life At Lakewood"), or a non-site source ("Personal Network")
  lead_source TEXT,
  stage TEXT,
  -- "2026-03": the month the contract was executed
  contract_month TEXT NOT NULL CHECK (contract_month ~ '^\d{4}-\d{2}$'),
  estimated_close_date DATE,
  closing_date DATE,
  offering_amount NUMERIC,
  -- Gross commission before agent splits (pre-split)
  revenue NUMERIC NOT NULL DEFAULT 0,
  -- Commission to the business owner (post-split)
  owner_commission NUMERIC NOT NULL DEFAULT 0,
  synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wr_contracts_month ON wr_contracts (contract_month);

-- ============================================================
-- EXPENSES: one amount per category per month, stored positive
-- ============================================================
CREATE TABLE IF NOT EXISTS wr_expenses (
  -- "2026-03"
  month TEXT NOT NULL CHECK (month ~ '^\d{4}-\d{2}$'),
  category TEXT NOT NULL CHECK (category IN (
    'marketing', 'software', 'contractors', 'payroll', 'travel', 'gifts', 'auto', 'recruitment', 'misc'
  )),
  amount NUMERIC NOT NULL CHECK (amount >= 0),
  source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'sheet', 'quickbooks')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (month, category)
);

-- ============================================================
-- SYNCS: when each feed last arrived, and why the last one failed
-- ============================================================
-- synced_at is the last successful sync; error is the last failure,
-- cleared by the next success.
CREATE TABLE IF NOT EXISTS wr_syncs (
  feed TEXT PRIMARY KEY,
  synced_at TIMESTAMPTZ,
  row_count INTEGER,
  error TEXT
);

ALTER TABLE wr_contracts ENABLE ROW LEVEL SECURITY;
ALTER TABLE wr_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE wr_syncs ENABLE ROW LEVEL SECURITY;
