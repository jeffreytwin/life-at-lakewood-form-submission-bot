-- Whether an agent is on Salesforce's "Close Rate (Trailing 12 Months)"
-- report, as of the last time it came through (webhooks/close-rates).
--
-- The hub only ever updated the agents the report names, so someone who
-- dropped off it kept their last close rate for good: on 2026-12-29 the
-- War Room's Agent Performance table showed an agent's 12-month rate from
-- September. Jeff, the same day: "If they're not on the report, they don't
-- show up." The report's webhook now marks who is on it and who isn't, and
-- the War Room leaves off anyone marked as not.
--
-- NULL is not known: an agent with no Salesforce user id (the frontlines
-- bot), or one the report hasn't spoken for yet. Only FALSE takes someone
-- off the table. Routing doesn't read this column.
--
-- (Applied to production 2026-12-29 via MCP.)
ALTER TABLE agents ADD COLUMN IF NOT EXISTS on_close_rate_report BOOLEAN;

-- So it holds from the start, not from the next nightly report: every
-- agent a close rate report has touched in the last day and a half is on
-- it, and the others with a Salesforce user id are not. (Each report run
-- updates the agents it names, which moves their updated_at.) The report
-- itself decides from its next run on.
UPDATE agents
   SET on_close_rate_report = (updated_at > now() - interval '36 hours')
 WHERE salesforce_user_id IS NOT NULL
   AND on_close_rate_report IS NULL;
