-- 112: An agent's goal for the year is one of two kinds (Jeff, 2026-12-18):
-- a number of contracts, as before, or a commission-to-agent amount in
-- dollars. Each row holds exactly one of them.
--
-- The contracts goals already set are kept as they are. The version of the
-- hub running before this one writes contracts only, which still passes.
--
-- (Applied to production 2026-12-18 via MCP.)

ALTER TABLE wr_agent_goals
  ALTER COLUMN contracts DROP NOT NULL,
  -- Commission to the agent over the year, in dollars
  ADD COLUMN IF NOT EXISTS commission NUMERIC CHECK (commission > 0);

ALTER TABLE wr_agent_goals DROP CONSTRAINT IF EXISTS wr_agent_goals_one_kind;
ALTER TABLE wr_agent_goals
  ADD CONSTRAINT wr_agent_goals_one_kind CHECK ((contracts IS NOT NULL) <> (commission IS NOT NULL));
