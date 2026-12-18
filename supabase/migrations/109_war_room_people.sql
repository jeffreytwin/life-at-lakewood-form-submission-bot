-- 109: The War Room's People table (Jeff, 2026-12-18). Hand raises and
-- response time come off it for average deal size (the contracts' Offering
-- Amount, already stored) and commission to the agent, a column Jeff added
-- to the Salesforce report "Booked Commission This Year - Owner" that day.
-- Each salesperson also carries a tag: Inactive for one no longer with the
-- team (agents.is_active, as the Agents page has it), Rookie for one in
-- their first twelve months, counted from the start date entered there.
--
-- (Applied to production 2026-12-18 via MCP.)

-- The salesperson's share of the commission. Null when the contract has
-- none entered, or the report came without the column.
ALTER TABLE wr_contracts
  ADD COLUMN IF NOT EXISTS agent_commission NUMERIC;

-- The day the agent joined the team: their Created Date under People in
-- Salesforce (Jeff, 2026-12-18). Null until entered on the Agents page: it
-- is never guessed from created_at, which for most of the team is the day
-- the hub began.
--
-- Filled in on production the same day from Jeff's screenshot of that
-- list, for the ten agents on it. The agents not on it were created before
-- the oldest one shown (2024-12-14), so they are left empty and are not
-- rookies either way.
ALTER TABLE agents
  ADD COLUMN IF NOT EXISTS start_date DATE;
