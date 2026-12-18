-- 111: The War Room's Agent Performance table (Jeff, 2026-12-18), which
-- was People: each agent's annual goal for contracts, set on the page and
-- held against their pace; and where the overall close rate comes from.
--
-- (Applied to production 2026-12-18 via MCP.)

-- One goal per salesperson per year. A salesperson is known by name, as
-- everywhere on the table (Salesforce's contracts carry the owner's name,
-- and not everyone who books is an agent in the hub): person_key is the
-- name in lower case, letters only.
CREATE TABLE IF NOT EXISTS wr_agent_goals (
  year INTEGER NOT NULL CHECK (year BETWEEN 2000 AND 2100),
  person_key TEXT NOT NULL CHECK (person_key <> ''),
  -- As shown when the goal was set
  name TEXT NOT NULL,
  -- Contracts booked in the year
  contracts INTEGER NOT NULL CHECK (contracts > 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (year, person_key)
);

ALTER TABLE wr_agent_goals ENABLE ROW LEVEL SECURITY;

-- The Salesforce report the overall (all-time) close rates are read from:
-- a copy of "Close Rate (Trailing 12 Months)" with its dates set to All
-- Time. Null until Jeff has made one; agents.close_rate_all_time, which
-- has been 0 for everyone since the hub began, is not shown until then.
ALTER TABLE system_settings
  ADD COLUMN IF NOT EXISTS wr_all_time_close_rate_report_id TEXT;
